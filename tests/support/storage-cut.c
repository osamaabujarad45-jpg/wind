/* Storage faults for tests/power-cut-drill.mjs, loaded with LD_PRELOAD into the API process. It only touches files below
 * WIND_CUT_ROOT and does nothing until the file WIND_CUT_ARM exists. That file holds "<n> <action> <turn>": operation n (writes,
 * truncations, deletions and syncs, counted from the moment it is armed, again for each new turn) triggers the action.
 *   count       only count                 enospc / eio / erofs   every write from n on fails
 *   synceio     every sync from the n-th sync on fails, after the data was handed to the kernel; the report also names what went
 *               before ("write", "change", "synced"), so a success can be held against what had really been synced
 *   kill        half of write n lands, then SIGKILL       power   the same, with the file system cut first
 *   killafter / powerafter   operation n completes first
 *   nosync      negative control: syncs lie, and operation n cuts the power
 * The cut is ext4's shutdown ioctl without a log flush: nothing that was not synced reaches the disk image. It stops the whole file
 * system, so it is refused unless the folder is itself the mount point of an ext4 disk on a loop device: never the machine's own disk. */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysmacros.h>
#include <sys/vfs.h>
#include <sys/uio.h>
#include <unistd.h>

static atomic_int seen, syncs, turn;
static int raw_open(const char *path, int flags) { return (int)syscall(SYS_openat, AT_FDCWD, path, flags, 0600); }

/* A disposable disk: ext4, on a loop device (major 7), and `path` is where it is mounted, not a folder inside it or `/`. */
static int disposable(const char *path) {
  char parent[600];
  struct stat here, above;
  struct statfs fs;
  if (!path || snprintf(parent, sizeof parent, "%s/..", path) >= (int)sizeof parent) return 0;
  return !stat(path, &here) && !stat(parent, &above) && !statfs(path, &fs) && S_ISDIR(here.st_mode)
    && here.st_dev != above.st_dev && major(here.st_dev) == 7 && fs.f_type == 0xEF53;
}
/* Cuts that disk, or returns -1 without touching anything. */
static int cut(const char *path) {
  unsigned flags = 2; /* EXT4_GOING_FLAGS_NOLOGFLUSH */
  if (!disposable(path)) { errno = EPERM; return -1; }
  int fd = raw_open(path, O_RDONLY | O_DIRECTORY);
  return fd < 0 ? -1 : ioctl(fd, _IOR('X', 125, unsigned), &flags);
}

/* 0 when unarmed; otherwise fills the plan. A new turn starts the counters again. */
static int armed(int *n, char *action) {
  const char *path = getenv("WIND_CUT_ARM");
  int fd = path ? raw_open(path, O_RDONLY) : -1;
  if (fd < 0) return 0;
  char text[64] = {0};
  long size = syscall(SYS_read, fd, text, sizeof text - 1);
  syscall(SYS_close, fd);
  int now;
  if (size <= 0 || sscanf(text, "%d %15s %d", n, action, &now) != 3) return 0;
  if (atomic_exchange(&turn, now) != now) { atomic_store(&seen, 0); atomic_store(&syncs, 0); }
  return 1;
}
static int inside(const char *path) {
  const char *root = getenv("WIND_CUT_ROOT");
  size_t length = root ? strlen(root) : 0;
  return length && !strncmp(path, root, length) && path[length] == '/';
}
static int named(int fd, char *path, size_t size) {
  char link[64];
  snprintf(link, sizeof link, "/proc/self/fd/%d", fd);
  long length = readlink(link, path, size - 1);
  if (length <= 0) return 0;
  path[length] = 0;
  return inside(path);
}
static void report(int index, const char *kind, const char *path, size_t size) {
  char line[600];
  int length = snprintf(line, sizeof line, "%d %s %s %zu\n", index, kind, strrchr(path, '/') + 1, size);
  int fd = (int)syscall(SYS_openat, AT_FDCWD, getenv("WIND_CUT_REPORT"), O_WRONLY | O_CREAT | O_APPEND, 0600);
  if (fd >= 0) { syscall(SYS_write, fd, line, length); syscall(SYS_close, fd); }
}
static void stop(int power) {
  if (power && cut(getenv("WIND_CUT_ROOT"))) report(-1, "CUT-FAILED", "/x", (size_t)errno);
  syscall(SYS_kill, getpid(), SIGKILL);
  for (;;) pause();
}

enum kind { WRITE, CHANGE, SYNC };
static const char *names[] = { "write", "change", "sync" };
/* Returns 1 with errno set when the call must fail, 2 when it must be skipped as a success, 0 to go ahead. *after: stop once done.
 * `half` performs half of a write before the stop. */
static int gate(enum kind kind, const char *path, size_t size, void (*half)(void *), void *call, int *after) {
  int n; char action[16];
  if (!armed(&n, action)) return 0;
  int index = atomic_fetch_add(&seen, 1) + 1;
  if (!strcmp(action, "count")) { report(index, names[kind], path, size); return 0; }
  if (!strcmp(action, "nosync")) {
    if (index >= n) { report(index, names[kind], path, size); stop(1); }
    return kind == SYNC ? 2 : 0;
  }
  if (!strcmp(action, "synceio")) {
    if (kind != SYNC) { report(index, names[kind], path, size); return 0; }
    int fails = atomic_fetch_add(&syncs, 1) + 1 >= n;
    report(index, fails ? "sync" : "synced", path, size);
    if (fails) errno = EIO;
    return fails;
  }
  if (index < n) return 0;
  int error = !strcmp(action, "enospc") ? ENOSPC : !strcmp(action, "eio") ? EIO : !strcmp(action, "erofs") ? EROFS : 0;
  if (error) { if (kind == SYNC) return 0; report(index, names[kind], path, size); errno = error; return 1; }
  report(index, names[kind], path, size);
  if (!strncmp(action, "kill", 4) || !strncmp(action, "power", 5)) {
    int power = action[0] == 'p';
    if (strstr(action, "after")) { *after = power ? 2 : 1; return 0; }
    if (half) half(call);
    stop(power);
  }
  return 0;
}

struct piece { int fd; const void *data; size_t size; off_t at; };
static void half_pwrite(void *call) { struct piece *p = call; syscall(SYS_pwrite64, p->fd, p->data, p->size / 2, p->at); }
static void half_write(void *call) { struct piece *p = call; syscall(SYS_write, p->fd, p->data, p->size / 2); }
#define FINISH(result) do { long out = (result); int saved = errno; if (after) stop(after == 2); errno = saved; return out; } while (0)

ssize_t pwrite64(int fd, const void *data, size_t size, off64_t at) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path)) { struct piece p = { fd, data, size, at }; if (gate(WRITE, path, size, half_pwrite, &p, &after)) return -1; }
  FINISH(syscall(SYS_pwrite64, fd, data, size, at));
}
ssize_t write(int fd, const void *data, size_t size) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path)) { struct piece p = { fd, data, size, 0 }; if (gate(WRITE, path, size, half_write, &p, &after)) return -1; }
  FINISH(syscall(SYS_write, fd, data, size));
}
int ftruncate64(int fd, off64_t size) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path) && gate(CHANGE, path, 0, 0, 0, &after)) return -1;
  FINISH(syscall(SYS_ftruncate, fd, size));
}
int unlink(const char *path) {
  int after = 0;
  if (inside(path) && gate(CHANGE, path, 0, 0, 0, &after)) return -1;
  FINISH(syscall(SYS_unlinkat, AT_FDCWD, path, 0));
}
static int synced(int fd, long call) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path)) switch (gate(SYNC, path, 0, 0, 0, &after)) { case 1: return -1; case 2: return 0; }
  FINISH(syscall(call, fd));
}
int fsync(int fd) { return synced(fd, SYS_fsync); }
int fdatasync(int fd) { return synced(fd, SYS_fdatasync); }

/* `cc -DCUT_TOOL` builds a command instead: `cut <mounted directory>` drops the unsynced writes of that disk from outside, and
 * `cut --check <directory>` only answers whether it would (exit 0) or refuses (exit 3). */
#ifdef CUT_TOOL
int main(int count, char **values) {
  if (count == 3 && !strcmp(values[1], "--check")) return disposable(values[2]) ? 0 : 3;
  if (count != 2) return 2;
  if (!cut(values[1])) return 0;
  fprintf(stderr, "not cut: %s\n", errno == EPERM ? "the folder is not the mount point of an ext4 disk on a loop device" : strerror(errno));
  return errno == EPERM ? 3 : 1;
}
#endif
