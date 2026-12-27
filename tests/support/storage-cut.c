/* Storage faults for tests/power-cut-drill.mjs, loaded with LD_PRELOAD into the API process. It only touches files below
 * WIND_CUT_ROOT and does nothing until the file WIND_CUT_ARM exists. That file holds "<n> <action> <turn>": operation n (writes,
 * truncations, deletions and syncs, counted from the moment it is armed, again for each new turn) triggers the action.
 *   count       only count                 enospc / eio / erofs   every write from n on fails
 *   synceio     every sync from the n-th sync on fails, after the data was handed to the kernel; the report records "synced"
 *               only after a sync syscall returns 0, and names prior "write"/"change" operations too
 *   kill        half of write n lands, then SIGKILL       power   the same, with the file system cut first
 *   killafter / powerafter   operation n completes first
 *   nosync      negative control: syncs lie, and operation n cuts the power
 * The cut is ext4's shutdown ioctl without a log flush: nothing that was not synced reaches the disk image. It stops the whole file
 * system, so it is refused unless the opened directory descriptor itself is the mount point of an ext4 loop device whose sysfs
 * backing_file matches WIND_CUT_BACKING (or CLI arg) and whose .wind-drill-token file matches WIND_CUT_TOKEN (or CLI arg). */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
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
static int raw_openat(int dirfd, const char *name, int flags) { return (int)syscall(SYS_openat, dirfd, name, flags, 0); }

static int valid_token_text(const char *token, size_t *out_len) {
  if (!token) return 0;
  size_t len = strlen(token);
  if (len < 32 || len > 128) return 0;
  for (size_t i = 0; i < len; i++) {
    unsigned char c = (unsigned char)token[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) return 0;
  }
  *out_len = len;
  return 1;
}

static int read_small(int fd, char *buf, size_t cap, size_t *out_len) {
  size_t total = 0;
  while (total < cap) {
    long got = syscall(SYS_read, fd, buf + total, cap - total);
    if (got < 0) { if (errno == EINTR) continue; return 0; }
    if (got == 0) break;
    total += (size_t)got;
  }
  *out_len = total;
  return 1;
}

/* Opens `path` without following a symlink and validates THAT exact opened descriptor before returning it:
 * mount point of an ext4 filesystem on a Linux loop device (major 7), whose sysfs backing_file matches `expected_backing`
 * and whose regular file `.wind-drill-token` on the same device matches `expected_token`. Returns fd >= 0, or -1 with EPERM. */
static int open_disposable(const char *path, const char *expected_backing, const char *expected_token) {
  size_t token_len = 0;
  char want_backing[PATH_MAX], sys_path[128], got_backing[PATH_MAX + 2], got_token[130];
  struct stat here, above, token_stat;
  struct statfs fs;
  if (!path || !expected_backing || !*expected_backing || !valid_token_text(expected_token, &token_len)) { errno = EPERM; return -1; }
  if (!realpath(expected_backing, want_backing)) { errno = EPERM; return -1; }
  int fd = raw_open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  if (fd < 0) { errno = EPERM; return -1; }
  if (fstat(fd, &here) || fstatat(fd, "..", &above, 0) || fstatfs(fd, &fs)
      || !S_ISDIR(here.st_mode) || here.st_dev == above.st_dev || major(here.st_dev) != 7 || fs.f_type != 0xEF53) {
    syscall(SYS_close, fd); errno = EPERM; return -1;
  }
  snprintf(sys_path, sizeof sys_path, "/sys/dev/block/%u:%u/loop/backing_file", major(here.st_dev), minor(here.st_dev));
  int bfd = raw_open(sys_path, O_RDONLY);
  size_t blen = 0;
  int bok = bfd >= 0 && read_small(bfd, got_backing, sizeof got_backing - 1, &blen);
  if (bfd >= 0) syscall(SYS_close, bfd);
  if (!bok || blen == 0) { syscall(SYS_close, fd); errno = EPERM; return -1; }
  while (blen > 0 && (got_backing[blen - 1] == '\n' || got_backing[blen - 1] == '\r')) blen--;
  got_backing[blen] = 0;
  if (strcmp(got_backing, want_backing) != 0) { syscall(SYS_close, fd); errno = EPERM; return -1; }
  int tfd = raw_openat(fd, ".wind-drill-token", O_RDONLY | O_NOFOLLOW);
  size_t tlen = 0;
  int tok = tfd >= 0 && !fstat(tfd, &token_stat) && S_ISREG(token_stat.st_mode) && token_stat.st_dev == here.st_dev
    && (size_t)token_stat.st_size == token_len && read_small(tfd, got_token, sizeof got_token - 1, &tlen)
    && tlen == token_len && !memcmp(got_token, expected_token, token_len);
  if (tfd >= 0) syscall(SYS_close, tfd);
  if (!tok) { syscall(SYS_close, fd); errno = EPERM; return -1; }
  return fd;
}
/* Cuts that exact validated descriptor, or returns -1 without touching anything. */
static int cut(const char *path, const char *expected_backing, const char *expected_token) {
  unsigned flags = 2; /* EXT4_GOING_FLAGS_NOLOGFLUSH */
  int fd = open_disposable(path, expected_backing, expected_token);
  if (fd < 0) return -1;
  int result = ioctl(fd, _IOR('X', 125, unsigned), &flags);
  int saved = errno;
  syscall(SYS_close, fd);
  errno = saved;
  return result;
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
  if (power && cut(getenv("WIND_CUT_ROOT"), getenv("WIND_CUT_BACKING"), getenv("WIND_CUT_TOKEN"))) report(-1, "CUT-FAILED", "/x", (size_t)errno);
  syscall(SYS_kill, getpid(), SIGKILL);
  for (;;) pause();
}

enum kind { WRITE, CHANGE, SYNC };
static const char *names[] = { "write", "change", "sync" };
/* Returns 1 with errno set when the call must fail, 2 when it must be skipped as a success, 0 to go ahead. *after: stop once done.
 * *sync_ok: operation index to report as "synced" only after a sync syscall returns 0. `half` performs half of a write before the stop. */
static int gate(enum kind kind, const char *path, size_t size, void (*half)(void *), void *call, int *after, int *sync_ok) {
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
    if (fails) { report(index, "sync", path, size); errno = EIO; return 1; }
    if (sync_ok) *sync_ok = index;
    return 0;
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
  if (named(fd, path, sizeof path)) { struct piece p = { fd, data, size, at }; if (gate(WRITE, path, size, half_pwrite, &p, &after, 0)) return -1; }
  FINISH(syscall(SYS_pwrite64, fd, data, size, at));
}
ssize_t write(int fd, const void *data, size_t size) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path)) { struct piece p = { fd, data, size, 0 }; if (gate(WRITE, path, size, half_write, &p, &after, 0)) return -1; }
  FINISH(syscall(SYS_write, fd, data, size));
}
int ftruncate64(int fd, off64_t size) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path) && gate(CHANGE, path, 0, 0, 0, &after, 0)) return -1;
  FINISH(syscall(SYS_ftruncate, fd, size));
}
int unlink(const char *path) {
  int after = 0;
  if (inside(path) && gate(CHANGE, path, 0, 0, 0, &after, 0)) return -1;
  FINISH(syscall(SYS_unlinkat, AT_FDCWD, path, 0));
}
static int synced(int fd, long call) {
  char path[512]; int after = 0, sync_ok = 0;
  if (named(fd, path, sizeof path)) switch (gate(SYNC, path, 0, 0, 0, &after, &sync_ok)) { case 1: return -1; case 2: return 0; }
  long out = syscall(call, fd);
  int saved = errno;
  if (sync_ok) report(sync_ok, out == 0 ? "synced" : "syncfail", path, out == 0 ? 0 : (size_t)saved);
  if (after) stop(after == 2);
  errno = saved;
  return (int)out;
}
int fsync(int fd) { return synced(fd, SYS_fsync); }
int fdatasync(int fd) { return synced(fd, SYS_fdatasync); }

/* `cc -DCUT_TOOL` builds a command instead: `cut <mounted directory> [backing-file] [token]` drops the unsynced writes of that
 * disk from outside, and `cut --check <directory> [backing-file] [token]` only answers whether it would (exit 0) or refuses (exit 3). */
#ifdef CUT_TOOL
int main(int count, char **values) {
  int check = count >= 2 && !strcmp(values[1], "--check");
  int base = check ? 2 : 1;
  int args = count - base;
  if (args != 1 && args != 3) return 2;
  const char *dir = values[base];
  const char *backing = args == 3 ? values[base + 1] : getenv("WIND_CUT_BACKING");
  const char *token = args == 3 ? values[base + 2] : getenv("WIND_CUT_TOKEN");
  if (check) {
    int fd = open_disposable(dir, backing, token);
    if (fd < 0) return 3;
    syscall(SYS_close, fd);
    return 0;
  }
  if (!cut(dir, backing, token)) return 0;
  fprintf(stderr, "not cut: %s\n", errno == EPERM ? "the folder is not this run's loop-mounted ext4 disk" : strerror(errno));
  return errno == EPERM ? 3 : 1;
}
#endif
