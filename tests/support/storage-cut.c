/* Storage faults for tests/power-cut-drill.mjs, loaded with LD_PRELOAD into the API process. It only touches files below
 * WIND_CUT_ROOT and does nothing until the file WIND_CUT_ARM exists. That file holds "<n> <action>": operation n (writes,
 * truncations, deletions and syncs, counted from the moment it is armed) triggers the action.
 *   count       only count                 enospc / eio / erofs   every write from n on fails
 *   synceio     every sync from n on fails, after the data was handed to the kernel
 *   kill        half of write n lands, then SIGKILL       power   the same, with the file system cut first
 *   killafter / powerafter   operation n completes first
 *   nosync      negative control: syncs lie, and operation n cuts the power
 * The cut is ext4's shutdown ioctl without a log flush: nothing that was not synced reaches the disk image. */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <unistd.h>

static atomic_int seen;
static int raw_open(const char *path, int flags) { return (int)syscall(SYS_openat, AT_FDCWD, path, flags, 0600); }

/* 0 when unarmed; otherwise fills the plan. Disarming resets the counter. */
static int armed(int *n, char *action) {
  const char *path = getenv("WIND_CUT_ARM");
  int fd = path ? raw_open(path, O_RDONLY) : -1;
  if (fd < 0) { atomic_store(&seen, 0); return 0; }
  char text[64] = {0};
  long size = syscall(SYS_read, fd, text, sizeof text - 1);
  syscall(SYS_close, fd);
  return size > 0 && sscanf(text, "%d %15s", n, action) == 2;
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
  if (power) {
    unsigned flags = 2; /* EXT4_GOING_FLAGS_NOLOGFLUSH */
    int fd = raw_open(getenv("WIND_CUT_ROOT"), O_RDONLY | O_DIRECTORY);
    if (fd < 0 || ioctl(fd, _IOR('X', 125, unsigned), &flags)) report(-1, "CUT-FAILED", "/x", (size_t)errno);
  }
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
  if (index < n) return 0;
  if (!strcmp(action, "synceio")) { if (kind != SYNC) return 0; report(index, names[kind], path, size); errno = EIO; return 1; }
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

/* `cc -DCUT_TOOL` builds a command instead: `cut <mounted directory>` cuts the power of that file system from outside. */
#ifdef CUT_TOOL
int main(int count, char **values) {
  unsigned flags = 2;
  int fd = count == 2 ? raw_open(values[1], O_RDONLY | O_DIRECTORY) : -1;
  return fd < 0 || ioctl(fd, _IOR('X', 125, unsigned), &flags) ? 1 : 0;
}
#endif
