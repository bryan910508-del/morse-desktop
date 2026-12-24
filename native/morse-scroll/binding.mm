#import <AppKit/AppKit.h>
#include <node_api.h>

// #293: when the fingers leave the trackpad. A page's wheel events carry no phases, so a swipe could only end once they
// had paused; tdesktop ends it on Qt's ScrollEnd and ScrollMomentum (ui/controls/swipe_handler.cpp:373-384), which Qt
// takes from the same NSEvent phase and momentumPhase. This listens to the scroll events AppKit gives this app's own
// windows (a local monitor — nothing of other apps, no permission) and hands every one on untouched; main is told only
// that a scroll began, was let go, began to coast, or stopped coasting, and when (milliseconds since 1970).
enum { Began = 1, Ended = 2, MomentumBegan = 3, MomentumEnded = 4 };
struct Signal { int kind; double at; };

static id monitor = nil;
static napi_threadsafe_function listener = nullptr;

static void deliver(napi_env env, napi_value callback, void *, void *data) {
  Signal *signal = static_cast<Signal *>(data);
  napi_value receiver, args[2];
  if (env && callback && napi_get_undefined(env, &receiver) == napi_ok && napi_create_int32(env, signal->kind, &args[0]) == napi_ok &&
      napi_create_double(env, signal->at, &args[1]) == napi_ok) napi_call_function(env, receiver, callback, 2, args, nullptr);
  delete signal;
}
static void tell(int kind, NSTimeInterval stamp) {
  if (!listener) return;
  const double ago = NSProcessInfo.processInfo.systemUptime - stamp;
  Signal *signal = new Signal{ kind, (NSDate.date.timeIntervalSince1970 - (ago > 0 && ago < 5 ? ago : 0)) * 1000 };
  if (napi_call_threadsafe_function(listener, signal, napi_tsfn_nonblocking) != napi_ok) delete signal;
}
static void finish(void *) {
  if (monitor) { [NSEvent removeMonitor:monitor]; monitor = nil; }
  if (listener) { napi_release_threadsafe_function(listener, napi_tsfn_abort); listener = nullptr; }
}
static napi_value stop(napi_env, napi_callback_info) { finish(nullptr); return nullptr; }
static napi_value start(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1], name; napi_valuetype type = napi_undefined;
  if (monitor || napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc != 1 || napi_typeof(env, argv[0], &type) != napi_ok || type != napi_function ||
      napi_create_string_utf8(env, "morse-scroll", NAPI_AUTO_LENGTH, &name) != napi_ok ||
      napi_create_threadsafe_function(env, argv[0], nullptr, name, 32, 1, nullptr, nullptr, nullptr, deliver, &listener) != napi_ok) {
    napi_throw_error(env, nullptr, "The scroll monitor could not start"); return nullptr;
  }
  // Neither keeps the app running, and both go with it.
  napi_unref_threadsafe_function(env, listener); napi_add_env_cleanup_hook(env, finish, nullptr);
  monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel handler:^NSEvent *(NSEvent *event) {
    const NSEventPhase phase = event.phase, momentum = event.momentumPhase;
    if (phase & NSEventPhaseBegan) tell(Began, event.timestamp);
    else if (phase & (NSEventPhaseEnded | NSEventPhaseCancelled)) tell(Ended, event.timestamp);
    if (momentum & NSEventPhaseBegan) tell(MomentumBegan, event.timestamp);
    else if (momentum & (NSEventPhaseEnded | NSEventPhaseCancelled)) tell(MomentumEnded, event.timestamp);
    return event;
  }];
  return nullptr;
}
static napi_value init(napi_env env, napi_value exports) {
  napi_value fn;
  if (napi_create_function(env, "start", NAPI_AUTO_LENGTH, start, nullptr, &fn) == napi_ok) napi_set_named_property(env, exports, "start", fn);
  if (napi_create_function(env, "stop", NAPI_AUTO_LENGTH, stop, nullptr, &fn) == napi_ok) napi_set_named_property(env, exports, "stop", fn);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
