/* Storage faults for tests/power-cut-drill.mjs, loaded with LD_PRELOAD into the API process. It only touches files on the
 * run-owned loop device below WIND_CUT_ROOT and does nothing until WIND_CUT_ARM exists inside the trusted scratch folder
 * WIND_CUT_WORK. That file holds "<n> <action> <turn>": operation n (writes, truncations, deletions and syncs, counted from
 * the moment it is armed, again for each new turn) triggers the action.
 *   count       only count                 enospc / eio / erofs   every write from n on fails
 *   synceio     every sync from the n-th sync on fails; "synced" is recorded ONLY after the kernel sync syscall returns 0
 *   kill        half of write n lands, then SIGKILL       power   the same, with the file system cut first
 *   killafter / powerafter   operation n completes first (syncs must return 0 before recording "synced")
 *   nosync      negative control: syncs lie, and operation n cuts the power
 * The cut is ext4's shutdown ioctl without a log flush: nothing that was not synced reaches the disk image. It is refused
 * unless the opened directory descriptor (O_NOFOLLOW) is the mount point of an ext4 loop device whose sysfs backing_file
 * matches the canonical backing path AND inode/dev, and whose regular .wind-drill-token file on that same device matches the
 * run's random token. A CUT-OK receipt is fsynced to the scratch report file ONLY after ioctl returns 0. */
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

#ifndef CUT_TOOL
static atomic_int seen, syncs, turn;
#endif
static int raw_open(const char *path, int flags) { return (int)syscall(SYS_openat, AT_FDCWD, path, flags, 0600); }
static int raw_openat(int dirfd, const char *name, int flags) { return (int)syscall(SYS_openat, dirfd, name, flags, 0600); }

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

static int parse_u64(const char *text, unsigned long long *out) {
  if (!text || *text < '0' || *text > '9') return 0;
  char *end = 0;
  errno = 0;
  unsigned long long v = strtoull(text, &end, 10);
  if (errno || !end || *end != 0) return 0;
  *out = v;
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

static int write_all_sync(int fd, const char *buf, size_t len) {
  size_t off = 0;
  while (off < len) {
    long wrote = syscall(SYS_write, fd, buf + off, len - off);
    if (wrote < 0) { if (errno == EINTR) continue; return -1; }
    if (!wrote) { errno = EIO; return -1; }
    off += (size_t)wrote;
  }
  return (int)syscall(SYS_fdatasync, fd);
}

static int path_under_dir(const char *path, const char *dir) {
  if (!path || !dir) return 0;
  size_t dlen = strlen(dir);
  return dlen > 1 && !strncmp(path, dir, dlen) && path[dlen] == '/';
}

#ifndef CUT_TOOL
/* Canonicalizes an existing path, or its existing parent for a new scratch file. */
static int canonical_candidate(const char *path, char *out, size_t cap) {
  if (!path || !out || cap == 0) return 0;
  char copy[PATH_MAX];
  size_t len = strlen(path);
  if (len == 0 || len >= sizeof copy) return 0;
  memcpy(copy, path, len + 1);
  char *slash = strrchr(copy, '/');
  if (!slash || slash == copy) return 0;
  const char *base = slash + 1;
  if (!*base || !strcmp(base, ".") || !strcmp(base, "..")) return 0;
  if (cap < PATH_MAX) return 0;
  if (realpath(path, out)) return 1;
  *slash = 0;
  char parent[PATH_MAX];
  if (!realpath(copy, parent)) return 0;
  if (snprintf(out, cap, "%s/%s", parent, base) >= (int)cap) return 0;
  return 1;
}

#endif

/* Resolve only direct children of a private scratch directory, against the descriptor we checked. */
static int open_work_child(const char *path, int flags) {
  const char *work = getenv("WIND_CUT_WORK");
  char canonical[PATH_MAX];
  struct stat dir_stat;
  if (!work || !*work || !path_under_dir(path, work) || !realpath(work, canonical) || strcmp(work, canonical)) {
    errno = EPERM; return -1;
  }
  const char *base = path + strlen(work) + 1;
  if (!*base || strchr(base, '/') || !strcmp(base, ".") || !strcmp(base, "..")) { errno = EPERM; return -1; }
  int work_dirfd = raw_open(work, O_DIRECTORY | O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  if (work_dirfd < 0) return -1;
  if (fstat(work_dirfd, &dir_stat) || dir_stat.st_uid != geteuid() || (dir_stat.st_mode & 0077)) {
    syscall(SYS_close, work_dirfd); errno = EPERM; return -1;
  }
  int fd = raw_openat(work_dirfd, base, flags | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK);
  int saved = errno;
  syscall(SYS_close, work_dirfd);
  errno = saved;
  return fd;
}

static int open_trusted_scratch(const char *path, int flags) {
  int fd = open_work_child(path, flags);
  if (fd < 0) return -1;
  struct stat st;
  if (fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_nlink != 1 || st.st_uid != geteuid()) {
    syscall(SYS_close, fd); errno = EPERM; return -1;
  }
  return fd;
}

static int mount_matches(const struct stat *root) {
  unsigned long long want_dev, want_ino;
  return S_ISDIR(root->st_mode) && major(root->st_dev) == 7
    && parse_u64(getenv("WIND_CUT_MOUNT_DEV"), &want_dev) && (unsigned long long)root->st_dev == want_dev
    && parse_u64(getenv("WIND_CUT_MOUNT_INO"), &want_ino) && (unsigned long long)root->st_ino == want_ino;
}

/* Opens `path` without following symlinks and validates THAT exact opened descriptor before returning it:
 * mount point of an ext4 filesystem on a Linux loop device (major 7), whose sysfs backing_file matches `expected_backing`
 * (and its mandatory file dev/ino identity), and whose regular file `.wind-drill-token` on the same device matches `expected_token`. */
static int open_disposable(const char *path, const char *expected_backing, const char *expected_token,
                           dev_t *out_dev, struct stat *out_backing) {
  size_t token_len = 0;
  char sys_path[128], got_backing[PATH_MAX + 2], got_token[130];
  struct stat here, above, token_stat, got_stat;
  struct statfs fs;
  if (!path || !expected_backing || !*expected_backing || !valid_token_text(expected_token, &token_len)) { errno = EPERM; return -1; }
  int fd = open_work_child(path, O_RDONLY | O_DIRECTORY);
  if (fd < 0) { errno = EPERM; return -1; }
  if (fstat(fd, &here) || !mount_matches(&here) || fstatat(fd, "..", &above, 0) || fstatfs(fd, &fs)
      || here.st_dev == above.st_dev || fs.f_type != 0xEF53) {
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
  unsigned long long want_bdev, want_bino;
  int image_fd = !strcmp(got_backing, expected_backing) ? open_trusted_scratch(expected_backing, O_RDONLY) : -1;
  int matched = image_fd >= 0 && !fstat(image_fd, &got_stat)
    && parse_u64(getenv("WIND_CUT_BACKING_DEV"), &want_bdev) && (unsigned long long)got_stat.st_dev == want_bdev
    && parse_u64(getenv("WIND_CUT_BACKING_INO"), &want_bino) && (unsigned long long)got_stat.st_ino == want_bino;
  if (image_fd >= 0) syscall(SYS_close, image_fd);
  if (!matched) { syscall(SYS_close, fd); errno = EPERM; return -1; }
  int tfd = raw_openat(fd, ".wind-drill-token", O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  size_t tlen = 0;
  int tok = tfd >= 0 && !fstat(tfd, &token_stat) && S_ISREG(token_stat.st_mode) && token_stat.st_dev == here.st_dev
    && (size_t)token_stat.st_size == token_len && read_small(tfd, got_token, sizeof got_token - 1, &tlen)
    && tlen == token_len && !memcmp(got_token, expected_token, token_len);
  if (tfd >= 0) syscall(SYS_close, tfd);
  if (!tok) { syscall(SYS_close, fd); errno = EPERM; return -1; }
  if (out_dev) *out_dev = here.st_dev;
  if (out_backing) *out_backing = got_stat;
  return fd;
}

#ifndef CUT_TOOL
static int append_report_line(const char *report_path, const char *line) {
  if (!report_path || !*report_path) return -1;
  int fd = open_trusted_scratch(report_path, O_WRONLY | O_CREAT | O_APPEND);
  if (fd < 0) return -1;
  int ok = write_all_sync(fd, line, strlen(line));
  if (syscall(SYS_close, fd)) return -1;
  return ok;
}
#endif

/* Cuts that exact validated descriptor, or returns -1 without touching anything. Writes a complete CUT-OK receipt ONLY after ioctl == 0. */
static int cut_with_receipt(const char *path, const char *expected_backing, const char *expected_token,
                            const char *report_path, const char *run_id, const char *step_id) {
  unsigned flags = 2; /* EXT4_GOING_FLAGS_NOLOGFLUSH */
  dev_t mdev = 0;
  struct stat backing;
  size_t token_len = 0;
  if (!report_path || !*report_path || !run_id || !*run_id || !step_id || !*step_id
      || strlen(run_id) > 128 || strlen(step_id) > 128 || !valid_token_text(expected_token, &token_len)) {
    errno = EINVAL; return -1;
  }
  int report_fd = open_trusted_scratch(report_path, O_WRONLY | O_CREAT | O_APPEND);
  if (report_fd < 0) return -1;
  int fd = open_disposable(path, expected_backing, expected_token, &mdev, &backing);
  if (fd < 0) {
    int error = errno;
    syscall(SYS_close, report_fd); errno = error; return -1;
  }
  int result = ioctl(fd, _IOR('X', 125, unsigned), &flags);
  int saved = errno;
  syscall(SYS_close, fd);
  char line[512];
  int len = result == 0
    ? snprintf(line, sizeof line, "CUT-OK %s %s %u:%u %llu %llu %zu\n", run_id, step_id, major(mdev), minor(mdev),
               (unsigned long long)backing.st_dev, (unsigned long long)backing.st_ino, token_len)
    : snprintf(line, sizeof line, "CUT-FAILED %s %s %d\n", run_id, step_id, saved);
  int written = len > 0 && (size_t)len < sizeof line && write_all_sync(report_fd, line, (size_t)len) == 0;
  if (syscall(SYS_close, report_fd) || !written) { errno = EIO; return -1; }
  errno = saved;
  return result;
}

#ifndef CUT_TOOL
/* 0 when unarmed; otherwise fills the plan. A new turn starts the counters again. */
static int armed(int *n, char *action, int *out_turn) {
  const char *path = getenv("WIND_CUT_ARM");
  int fd = path ? open_trusted_scratch(path, O_RDONLY) : -1;
  if (fd < 0) return 0;
  char text[64] = {0};
  size_t size = 0;
  int ok = read_small(fd, text, sizeof text - 1, &size);
  syscall(SYS_close, fd);
  int now;
  if (!ok || size == 0 || sscanf(text, "%d %15s %d", n, action, &now) != 3) return 0;
  if (atomic_exchange(&turn, now) != now) { atomic_store(&seen, 0); atomic_store(&syncs, 0); }
  if (out_turn) *out_turn = now;
  return 1;
}

static int inside(const char *path, const struct stat *target) {
  const char *root = getenv("WIND_CUT_ROOT");
  char candidate[PATH_MAX];
  struct stat here;
  int root_fd = open_work_child(root, O_RDONLY | O_DIRECTORY);
  if (root_fd < 0) return 0;
  int allowed = !fstat(root_fd, &here) && mount_matches(&here) && target->st_dev == here.st_dev
    && canonical_candidate(path, candidate, sizeof candidate) && path_under_dir(candidate, root);
  syscall(SYS_close, root_fd);
  return allowed;
}

static int named(int fd, char *path, size_t size) {
  char link[64];
  snprintf(link, sizeof link, "/proc/self/fd/%d", fd);
  long length = readlink(link, path, size - 1);
  if (length <= 0 || (size_t)length >= size - 1) return 0;
  path[length] = 0;
  struct stat st;
  return !fstat(fd, &st) && inside(path, &st);
}

static void report(int index, const char *kind, const char *path, size_t size) {
  char line[600];
  const char *base = strrchr(path, '/');
  const char *rid = getenv("WIND_CUT_RUN");
  if (!rid || !*rid) _exit(99);
  int cur_turn = atomic_load(&turn);
  int len = snprintf(line, sizeof line, "%d %s %s %zu %s %d\n", index, kind, base ? base + 1 : path, size, rid, cur_turn);
  if (len <= 0 || (size_t)len >= sizeof line || append_report_line(getenv("WIND_CUT_REPORT"), line) != 0) _exit(99);
}

static void stop(int power) {
  if (power) {
    char step_buf[32];
    snprintf(step_buf, sizeof step_buf, "%d", atomic_load(&turn));
    const char *step = getenv("WIND_CUT_STEP");
    if (cut_with_receipt(
      getenv("WIND_CUT_ROOT"),
      getenv("WIND_CUT_BACKING"),
      getenv("WIND_CUT_TOKEN"),
      getenv("WIND_CUT_REPORT"),
      getenv("WIND_CUT_RUN"),
      (step && *step) ? step : step_buf) != 0) _exit(99);
  }
  syscall(SYS_kill, getpid(), SIGKILL);
  for (;;) pause();
}

enum kind { WRITE, CHANGE, SYNC };
static const char *names[] = { "write", "change", "sync" };
/* Returns 1 with errno set when the call must fail, 2 when it must be skipped as a success, 0 to go ahead. *after: stop once done.
 * *sync_ok: operation index to report as "synced" only after a sync syscall returns 0. `half` performs half of a write before the stop. */
static int gate(enum kind kind, const char *path, size_t size, void (*half)(void *), void *call, int *after, int *sync_ok) {
  int n; char action[16];
  if (!armed(&n, action, NULL)) return 0;
  int index = atomic_fetch_add(&seen, 1) + 1;
  if (!strcmp(action, "count")) {
    if (kind == SYNC) { if (sync_ok) *sync_ok = index; return 0; }
    report(index, names[kind], path, size);
    return 0;
  }
  if (!strcmp(action, "nosync")) {
    if (index == n) { report(index, names[kind], path, size); stop(1); }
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
  if (!strncmp(action, "kill", 4) || !strncmp(action, "power", 5)) {
    if (index != n) return 0; /* Never move a failed post-operation cut to a later ordinal. */
    int power = action[0] == 'p';
    if (strstr(action, "after")) {
      if (kind == SYNC) { if (sync_ok) *sync_ok = index; }
      else report(index, names[kind], path, size);
      *after = power ? 2 : 1;
      return 0;
    }
    report(index, names[kind], path, size);
    if (half) half(call);
    stop(power);
  }
  report(index, names[kind], path, size);
  return 0;
}

struct piece { int fd; const void *data; size_t size; off_t at; };
static void half_pwrite(void *call) {
  struct piece *p = call;
  if (syscall(SYS_pwrite64, p->fd, p->data, p->size / 2, p->at) != (long)(p->size / 2)) _exit(99);
}
static void half_write(void *call) {
  struct piece *p = call;
  if (syscall(SYS_write, p->fd, p->data, p->size / 2) != (long)(p->size / 2)) _exit(99);
}
#define FINISH(result, expected) do { \
  long out = (result); int saved = errno; \
  if (after && out >= 0 && out == (long)(expected)) stop(after == 2); \
  errno = saved; return out; \
} while (0)

ssize_t pwrite64(int fd, const void *data, size_t size, off64_t at) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path)) { struct piece p = { fd, data, size, at }; if (gate(WRITE, path, size, half_pwrite, &p, &after, 0)) return -1; }
  FINISH(syscall(SYS_pwrite64, fd, data, size, at), size);
}
ssize_t write(int fd, const void *data, size_t size) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path)) { struct piece p = { fd, data, size, 0 }; if (gate(WRITE, path, size, half_write, &p, &after, 0)) return -1; }
  FINISH(syscall(SYS_write, fd, data, size), size);
}
int ftruncate64(int fd, off64_t size) {
  char path[512]; int after = 0;
  if (named(fd, path, sizeof path) && gate(CHANGE, path, 0, 0, 0, &after, 0)) return -1;
  FINISH(syscall(SYS_ftruncate, fd, size), 0);
}
int unlink(const char *path) {
  int after = 0;
  struct stat st;
  if (!lstat(path, &st) && S_ISREG(st.st_mode) && inside(path, &st) && gate(CHANGE, path, 0, 0, 0, &after, 0)) return -1;
  FINISH(syscall(SYS_unlinkat, AT_FDCWD, path, 0), 0);
}
static int synced(int fd, long call) {
  char path[512]; int after = 0, sync_ok = 0;
  if (named(fd, path, sizeof path)) switch (gate(SYNC, path, 0, 0, 0, &after, &sync_ok)) { case 1: return -1; case 2: return 0; }
  long out = syscall(call, fd);
  int saved = errno;
  if (sync_ok) report(sync_ok, out == 0 ? "synced" : "syncfail", path, out == 0 ? 0 : (size_t)saved);
  if (after && out == 0) stop(after == 2);
  errno = saved;
  return (int)out;
}
int fsync(int fd) { return synced(fd, SYS_fsync); }
int fdatasync(int fd) { return synced(fd, SYS_fdatasync); }

#else
/* `cc -DCUT_TOOL` builds a command instead:
 *   `cut --check <mounted-dir> [backing-file] [token]` -> exit 0 if valid, exit 3 if refused
 *   `cut <mounted-dir> [backing-file] [token] [receipt-file] [run-id] [step]` -> cuts and fsyncs CUT-OK receipt only after ioctl==0 */
int main(int count, char **values) {
  int check = count >= 2 && !strcmp(values[1], "--check");
  int base = check ? 2 : 1;
  int args = count - base;
  if (check ? (args != 1 && args != 3) : (args != 1 && args != 3 && args != 6)) return 2;
  const char *dir = values[base];
  const char *backing = args >= 3 ? values[base + 1] : getenv("WIND_CUT_BACKING");
  const char *token = args >= 3 ? values[base + 2] : getenv("WIND_CUT_TOKEN");
  const char *receipt = args == 6 ? values[base + 3] : getenv("WIND_CUT_REPORT");
  const char *run_id = args == 6 ? values[base + 4] : getenv("WIND_CUT_RUN");
  const char *step_id = args == 6 ? values[base + 5] : getenv("WIND_CUT_STEP");
  if (check) {
    int fd = open_disposable(dir, backing, token, NULL, NULL);
    if (fd < 0) return 3;
    syscall(SYS_close, fd);
    return 0;
  }
  if (!cut_with_receipt(dir, backing, token, receipt, run_id, step_id)) return 0;
  fprintf(stderr, "not cut: %s\n", errno == EPERM ? "the folder is not this run's loop-mounted ext4 disk" : strerror(errno));
  return errno == EPERM ? 3 : 1;
}
#endif
