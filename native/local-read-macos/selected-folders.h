#import <Foundation/Foundation.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <unistd.h>

static const int directoryFlags = O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW_ANY;

static NSString *descriptorPath(int fd) {
  char path[MAXPATHLEN];
  return fcntl(fd, F_GETPATH, path) == 0 ? [NSString stringWithUTF8String:path] : nil;
}

static NSString *identity(struct stat info) {
  return [NSString stringWithFormat:@"%u:%llu:%lld:%ld", (unsigned int)info.st_dev,
    (unsigned long long)info.st_ino, (long long)info.st_birthtimespec.tv_sec, info.st_birthtimespec.tv_nsec];
}

static BOOL validRelativePath(NSString *path) {
  if (![path isKindOfClass:NSString.class]) return NO;
  const char *utf8 = path.UTF8String;
  if (!utf8 || strlen(utf8) >= MAXPATHLEN) return NO;
  if ([path rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound ||
      [path containsString:@"\\"]) return NO;
  if (!path.length) return YES;
  NSArray *parts = [path componentsSeparatedByString:@"/"];
  if (parts.count > 32) return NO;
  for (NSString *part in parts) {
    if (!part.length || [part isEqual:@"."] || [part isEqual:@".."]) return NO;
  }
  return YES;
}

static BOOL matchesRoot(int fd, NSString *path, NSString *pin) {
  struct stat info;
  return fstat(fd, &info) == 0 && S_ISDIR(info.st_mode) &&
    [identity(info) isEqual:pin] && [descriptorPath(fd) isEqual:path];
}

// Open relative to the pinned root and reject symlinks in every component, including the leaf.
static int openEntry(int root, NSString *path, int flags, NSString *expected) {
  int fd = path.length ? openat(root, path.fileSystemRepresentation, flags | O_NOFOLLOW_ANY | O_CLOEXEC) : fcntl(root, F_DUPFD_CLOEXEC, 0);
  if (fd < 0) return -1;
  if ([descriptorPath(fd) isEqual:expected]) return fd;
  close(fd);
  return -1;
}

static BOOL listEntries(int fd, NSString *rootPath, NSString *relative, NSUInteger depth,
    NSUInteger limit, NSUInteger *budget, NSMutableArray *entries, BOOL *truncated) {
  DIR *directory = fdopendir(fd);
  if (!directory) {
    close(fd);
    return NO;
  }
  NSString *expected = relative.length ? [rootPath stringByAppendingPathComponent:relative] : rootPath;
  BOOL ok = YES;
  while (YES) {
    errno = 0;
    struct dirent *entry = readdir(directory);
    if (!entry) {
      ok = errno == 0;
      break;
    }
    if (*budget == 0 || entries.count == limit) {
      *truncated = YES;
      break;
    }
    (*budget)--;
    NSString *name = [NSString stringWithUTF8String:entry->d_name];
    if (!name) continue;
    NSString *path = relative.length ? [relative stringByAppendingFormat:@"/%@", name] : name;
    if (!validRelativePath(name) || !validRelativePath(path)) continue;

    struct stat info;
    if (fstatat(fd, entry->d_name, &info, AT_SYMLINK_NOFOLLOW) != 0) continue;
    BOOL isDirectory = S_ISDIR(info.st_mode);
    if (!isDirectory && !S_ISREG(info.st_mode)) continue;
    [entries addObject:@{@"path":path, @"kind":isDirectory ? @"directory" : @"file"}];
    if (isDirectory && depth > 1 && entries.count < limit && *budget > 0) {
      int child = openEntry(fd, name, directoryFlags, [rootPath stringByAppendingPathComponent:path]);
      if (child >= 0 && !listEntries(child, rootPath, path, depth-1, limit, budget, entries, truncated)) {
        ok = NO;
        break;
      }
    } else if (isDirectory && depth > 1) {
      *truncated = YES;
    }
  }
  ok = ok && [descriptorPath(fd) isEqual:expected];
  closedir(directory);
  return ok;
}

enum { textLimit = 64 * 1024 };

static NSDictionary *readText(int fd) {
  uint8_t bytes[textLimit+1];
  size_t used = 0;
  while (used < sizeof(bytes)) {
    ssize_t count = read(fd, bytes+used, sizeof(bytes)-used);
    if (count < 0 && errno == EINTR) continue;
    if (count < 0) return nil;
    if (count == 0) break;
    used += (size_t)count;
  }
  BOOL truncated = used > textLimit;
  if (truncated) {
    used = textLimit;
    // Back up to the start of a character cut by the byte limit.
    while (used > 0 && (bytes[used] & 0xc0) == 0x80) used--;
  }
  for (size_t i = 0; i < used; i++) {
    if ((bytes[i] < 0x20 && bytes[i] != '\t' && bytes[i] != '\n' && bytes[i] != '\r') ||
        bytes[i] == 0x7f) return nil;
  }
  NSString *text = [[NSString alloc] initWithBytes:bytes length:used encoding:NSUTF8StringEncoding];
  return text ? @{@"text":text, @"truncated":@(truncated)} : nil;
}

static id folderOperation(int root, NSString *rootPath, NSDictionary *op) {
  NSString *path = op[@"path"];
  if (!validRelativePath(path)) return nil;
  NSString *expected = path.length ? [rootPath stringByAppendingPathComponent:path] : rootPath;
  NSString *action = op[@"action"];
  if ([action isEqual:@"listFolderEntries"]) {
    NSInteger depth = [op[@"depth"] integerValue];
    NSInteger limit = [op[@"limit"] integerValue];
    if (depth < 1 || depth > 4 || limit < 1 || limit > 100) return nil;
    NSMutableArray *entries = [NSMutableArray array];
    NSUInteger budget = 4 * limit + 16;
    BOOL truncated = NO;
    int fd = openEntry(root, path, directoryFlags, expected);
    if (fd < 0 || !listEntries(fd, rootPath, path, depth, limit, &budget, entries, &truncated)) return nil;
    return @{@"entries":entries, @"truncated":@(truncated)};
  }
  BOOL metadata = [action isEqual:@"readFolderMetadata"];
  if (!path.length || (!metadata && ![action isEqual:@"readFolderText"])) return nil;

  // O_EVTONLY enables metadata without opening a special file for I/O.
  int fd = openEntry(root, path, O_EVTONLY, expected);
  if (fd < 0) return nil;
  struct stat info;
  id result = nil;
  if (fstat(fd, &info) == 0 && (S_ISREG(info.st_mode) || (metadata && S_ISDIR(info.st_mode)))) {
    if (metadata) {
      NSISO8601DateFormatter *format = [NSISO8601DateFormatter new];
      NSString *modified = [format stringFromDate:[NSDate dateWithTimeIntervalSince1970:info.st_mtime]];
      result = S_ISDIR(info.st_mode) ? @{@"kind":@"directory", @"modified":modified} :
        @{@"kind":@"file", @"modified":modified, @"bytes":@(MIN(info.st_size, 9007199254740991LL))};
    } else {
      int file = openEntry(root, path, O_RDONLY | O_NONBLOCK, expected);
      if (file >= 0) {
        struct stat opened;
        if (fstat(file, &opened) == 0 && S_ISREG(opened.st_mode) &&
            opened.st_dev == info.st_dev && opened.st_ino == info.st_ino) {
          result = readText(file);
          if (![descriptorPath(file) isEqual:expected]) result = nil;
        }
        close(file);
      }
    }
  }
  if (![descriptorPath(fd) isEqual:expected]) result = nil;
  close(fd);
  return result;
}

static id selectedFolders(NSDictionary *input) {
  NSString *kind = input[@"kind"];
  NSString *path = input[@"root"];
  if (![path isKindOfClass:NSString.class] || ![path hasPrefix:@"/"] ||
      [path isEqual:@"/"] || [path isEqual:@"/Volumes"] ||
      [path rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound) return nil;
  const char *rootPath = path.fileSystemRepresentation;
  if (!rootPath) return nil;
  int root = open(rootPath, directoryFlags);
  if (root < 0) return nil;
  id result = nil;
  NSString *pin = input[@"pin"];
  if ([kind isEqual:@"inspect"]) {
    struct stat info;
    struct statfs volume;
    if (fstat(root, &info) == 0 && fstatfs(root, &volume) == 0 &&
        strcmp(rootPath, volume.f_mntonname) != 0 &&
        [descriptorPath(root) isEqual:path]) {
      result = identity(info);
    }
  } else if (matchesRoot(root, path, pin)) {
    if ([kind isEqual:@"available"]) result = @YES;
    if ([kind isEqual:@"operation"]) result = folderOperation(root, path, input[@"operation"]);
    if (!matchesRoot(root, path, pin)) result = nil;
  }
  close(root);
  return result;
}
