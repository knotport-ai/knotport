#import <AppKit/NSWorkspace.h>
#import <Foundation/Foundation.h>
#import <IOKit/ps/IOPSKeys.h>
#import <IOKit/ps/IOPowerSources.h>
#import <mach/mach.h>
#import <stdatomic.h>

// Use the SDK's Mach types and mach_task_self() macro directly. Both the
// out-of-line tick array and the host send right belong to the caller.
int kp_host(uint32_t ticks[4], uint64_t pages[5]) {
    mach_port_t host = mach_host_self();
    processor_info_array_t data = NULL;
    natural_t processors = 0;
    mach_msg_type_number_t count = 0;
    int status = host_processor_info(host, PROCESSOR_CPU_LOAD_INFO, &processors, &data, &count);
    if (status == KERN_SUCCESS) {
        if (processors == 0 || count != processors * CPU_STATE_MAX) {
            status = KERN_INVALID_VALUE;
        } else {
            for (unsigned i = 0; i < count; ++i) ticks[i % CPU_STATE_MAX] += (uint32_t)data[i];
        }
        if (vm_deallocate(mach_task_self(), (vm_address_t)data, count * sizeof(*data)))
            status = KERN_FAILURE;
    }
    if (status == KERN_SUCCESS) {
        vm_statistics64_data_t vm = {};
        count = HOST_VM_INFO64_COUNT;
        status = host_statistics64(host, HOST_VM_INFO64, (host_info64_t)&vm, &count);
        pages[0] = vm.internal_page_count;
        pages[1] = vm.purgeable_count;
        pages[2] = vm.wire_count;
        pages[3] = vm.compressor_page_count;
        pages[4] = vm_kernel_page_size;
    }
    mach_port_deallocate(mach_task_self(), host);
    return status;
}

static atomic_bool dirty = true;
static atomic_bool sleeping = false;
static void powerChanged(void * __unused context) { dirty = true; }

// Registered once on the detached helper's main run loop, for its lifetime.
bool kp_observe(void) {
    if (![NSThread isMainThread]) return false;
    @autoreleasepool {
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            CFRunLoopSourceRef source = IOPSNotificationCreateRunLoopSource(powerChanged, NULL);
            if (source) {
                CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopDefaultMode);
                CFRelease(source);
            }
            NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
            void (^changed)(NSNotification *) = ^(NSNotification * __unused note) { dirty = true; };
            if (@available(macOS 12.0, *)) {
                [center addObserverForName:NSProcessInfoPowerStateDidChangeNotification
                                   object:nil queue:nil usingBlock:changed];
            }
            [center addObserverForName:NSProcessInfoThermalStateDidChangeNotification
                               object:nil queue:nil usingBlock:changed];
            NSNotificationCenter *workspace = NSWorkspace.sharedWorkspace.notificationCenter;
            [workspace addObserverForName:NSWorkspaceWillSleepNotification object:nil queue:nil
                               usingBlock:^(NSNotification * __unused note) { sleeping = true; dirty = true; }];
            [workspace addObserverForName:NSWorkspaceDidWakeNotification object:nil queue:nil
                               usingBlock:^(NSNotification * __unused note) { sleeping = false; dirty = true; }];
        });
    }
    return true;
}

void kp_wait(double seconds) {
    @autoreleasepool {
        if (CFRunLoopRunInMode(kCFRunLoopDefaultMode, seconds, true) == kCFRunLoopRunFinished) {
            // A headless host may have no notification sources to wait on.
            [NSThread sleepForTimeInterval:seconds];
        }
    }
}

bool kp_dirty(void) { return atomic_exchange(&dirty, false); }
bool kp_sleeping(void) { return sleeping; }

bool kp_power(int32_t values[5]) {
    @autoreleasepool {
        NSProcessInfo *process = NSProcessInfo.processInfo;
        if (@available(macOS 12.0, *)) values[3] = process.lowPowerModeEnabled;
        values[4] = (int32_t)process.thermalState;
        CFTypeRef info = IOPSCopyPowerSourcesInfo();
        if (!info) return false;
        NSArray *sources = CFBridgingRelease(IOPSCopyPowerSourcesList(info));
        NSString *supply = (__bridge NSString *)IOPSGetProvidingPowerSourceType(info);
        if ([supply isEqual:@kIOPSACPowerValue]) values[0] = 1;
        if ([supply isEqual:@kIOPSBatteryPowerValue]) values[0] = 0;
        for (id source in sources) {
            NSDictionary *d = (__bridge NSDictionary *)IOPSGetPowerSourceDescription(
                info, (__bridge CFTypeRef)source);
            if (![d[@kIOPSTypeKey] isEqual:@kIOPSInternalBatteryType]) continue;
            NSString *state = d[@kIOPSPowerSourceStateKey];
            if ([state isEqual:@kIOPSACPowerValue]) values[0] = 1;
            if ([state isEqual:@kIOPSBatteryPowerValue]) values[0] = 0;
            int maximum = [d[@kIOPSMaxCapacityKey] intValue];
            if (maximum > 0 && d[@kIOPSCurrentCapacityKey])
                values[1] = (int32_t)(10000LL * [d[@kIOPSCurrentCapacityKey] intValue] / maximum);
            if (values[0] == 0 && d[@kIOPSTimeToEmptyKey] && ![d[@kIOPSIsChargingKey] boolValue])
                values[2] = [d[@kIOPSTimeToEmptyKey] intValue];
            break;
        }
        CFRelease(info);
        return sources != nil;
    }
}
