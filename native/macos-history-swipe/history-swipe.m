#import <AppKit/AppKit.h>
#include <node_api.h>
#include <stdlib.h>

// Electron 45 no longer emits scroll-touch-begin/end, and DOM wheel events carry no phase, so
// finger down and finger lift come from AppKit. Momentum events have phase None and are skipped.
typedef enum { PhaseBegin = 0, PhaseLift = 1, PhaseCancel = 2 } Phase;

typedef struct {
  Phase phase;
  double windowNumber;
  // Seconds since startup, the clock of NSProcessInfo.systemUptime.
  NSTimeInterval timestamp;
} PhaseEvent;

static id monitor = nil;
static napi_threadsafe_function phaseCallback = NULL;

static void callJs(napi_env env, napi_value callback, void *context, void *data) {
  PhaseEvent *event = data;
  if (env != NULL && callback != NULL) {
    const char *name = event->phase == PhaseBegin ? "begin" : event->phase == PhaseLift ? "lift" : "cancel";
    // How long the event waited before reaching JS, so a busy main thread doesn't read as a pause.
    double ageMs = MAX(0, (NSProcessInfo.processInfo.systemUptime - event->timestamp) * 1000);
    napi_value argv[3];
    napi_value undefined;
    napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &argv[0]);
    napi_create_double(env, event->windowNumber, &argv[1]);
    napi_create_double(env, ageMs, &argv[2]);
    napi_get_undefined(env, &undefined);
    napi_call_function(env, undefined, callback, 3, argv, NULL);
  }
  free(event);
}

static void post(Phase phase, NSEvent *source) {
  if (phaseCallback == NULL) return;
  PhaseEvent *event = malloc(sizeof(PhaseEvent));
  if (event == NULL) return;
  event->phase = phase;
  event->windowNumber = (double)source.windowNumber;
  event->timestamp = source.timestamp;
  if (napi_call_threadsafe_function(phaseCallback, event, napi_tsfn_nonblocking) != napi_ok) {
    free(event);
  }
}

static void stopMonitor(void) {
  if (monitor != nil) {
    [NSEvent removeMonitor:monitor];
    monitor = nil;
  }
  if (phaseCallback != NULL) {
    napi_release_threadsafe_function(phaseCallback, napi_tsfn_release);
    phaseCallback = NULL;
  }
}

static napi_value start(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_valuetype type = napi_undefined;
  bool started = false;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc == 1) napi_typeof(env, argv[0], &type);
  if (monitor == nil && type == napi_function && NSThread.isMainThread) {
    napi_value name;
    napi_create_string_utf8(env, "knotportHistorySwipe", NAPI_AUTO_LENGTH, &name);
    if (napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1, NULL, NULL, NULL, callJs,
                                        &phaseCallback) == napi_ok) {
      // A running monitor must not keep the main process alive at quit.
      napi_unref_threadsafe_function(env, phaseCallback);
      monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel
                                                      handler:^NSEvent *(NSEvent *event) {
                                                        switch (event.phase) {
                                                          case NSEventPhaseBegan:
                                                            post(PhaseBegin, event);
                                                            break;
                                                          case NSEventPhaseEnded:
                                                            post(PhaseLift, event);
                                                            break;
                                                          case NSEventPhaseCancelled:
                                                            post(PhaseCancel, event);
                                                            break;
                                                          default:
                                                            break;
                                                        }
                                                        return event;
                                                      }];
      started = monitor != nil;
      if (!started) stopMonitor();
    }
  }
  napi_value result;
  napi_get_boolean(env, started, &result);
  return result;
}

static napi_value stop(napi_env env, napi_callback_info info) {
  stopMonitor();
  return NULL;
}

static napi_value initialize(napi_env env, napi_value exports) {
  napi_value startFunction;
  napi_value stopFunction;
  napi_create_function(env, "start", NAPI_AUTO_LENGTH, start, NULL, &startFunction);
  napi_create_function(env, "stop", NAPI_AUTO_LENGTH, stop, NULL, &stopFunction);
  napi_set_named_property(env, exports, "start", startFunction);
  napi_set_named_property(env, exports, "stop", stopFunction);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, initialize)
