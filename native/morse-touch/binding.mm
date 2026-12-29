#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#include <node_api.h>

// #1233: the Mac's Touch ID window, raised here so that it can be taken away again. Electron's promptTouchID keeps its LAContext to itself:
// a lock opened with the passcode left the window standing. The same question as Electron's (the user is there: a finger, a watch or the
// Mac's own password), one at a time; cancel() takes the one up away (LAContext invalidate). Called on the main thread only.
enum { No = 0, Yes = 1 };

static LAContext *asking = nil;

static void deliver(napi_env env, napi_value callback, void *, void *data) {
  napi_value receiver, answer;
  if (env && callback && napi_get_undefined(env, &receiver) == napi_ok &&
      napi_create_int32(env, static_cast<int>(reinterpret_cast<intptr_t>(data)), &answer) == napi_ok) napi_call_function(env, receiver, callback, 1, &answer, nullptr);
}
static void take(void *) { if (asking) { [asking invalidate]; asking = nil; } }
static napi_value cancel(napi_env, napi_callback_info) { take(nullptr); return nullptr; }
// ask(reason, answered): answered(1) for yes, answered(0) for anything else, once.
static napi_value ask(napi_env env, napi_callback_info info) {
  size_t argc = 2, length = 0; napi_value argv[2], name; napi_valuetype type = napi_undefined; char reason[512];
  napi_threadsafe_function listener = nullptr;
  if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok || argc != 2 || napi_get_value_string_utf8(env, argv[0], reason, sizeof reason, &length) != napi_ok || !length ||
      napi_typeof(env, argv[1], &type) != napi_ok || type != napi_function || napi_create_string_utf8(env, "morse-touch", NAPI_AUTO_LENGTH, &name) != napi_ok) {
    napi_throw_type_error(env, nullptr, "ask(reason, answered)"); return nullptr;
  }
  NSString *words = [NSString stringWithUTF8String:reason];
  SecAccessControlRef control = SecAccessControlCreateWithFlags(kCFAllocatorDefault, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, kSecAccessControlPrivateKeyUsage | kSecAccessControlUserPresence, nullptr);
  if (!words || !control || napi_create_threadsafe_function(env, argv[1], nullptr, name, 0, 1, nullptr, nullptr, nullptr, deliver, &listener) != napi_ok) {
    if (control) CFRelease(control);
    napi_throw_error(env, nullptr, "The Touch ID window could not open"); return nullptr;
  }
  napi_unref_threadsafe_function(env, listener);
  take(nullptr);
  LAContext *context = asking = [[LAContext alloc] init];
  // The answer comes on a queue of the system's own.
  [context evaluateAccessControl:control operation:LAAccessControlOperationUseKeySign localizedReason:words reply:^(BOOL success, NSError *) {
    napi_call_threadsafe_function(listener, reinterpret_cast<void *>(static_cast<intptr_t>(success ? Yes : No)), napi_tsfn_nonblocking);
    napi_release_threadsafe_function(listener, napi_tsfn_release);
  }];
  CFRelease(control);
  return nullptr;
}
static napi_value init(napi_env env, napi_value exports) {
  napi_value fn;
  if (napi_create_function(env, "ask", NAPI_AUTO_LENGTH, ask, nullptr, &fn) == napi_ok) napi_set_named_property(env, exports, "ask", fn);
  if (napi_create_function(env, "cancel", NAPI_AUTO_LENGTH, cancel, nullptr, &fn) == napi_ok) napi_set_named_property(env, exports, "cancel", fn);
  napi_add_env_cleanup_hook(env, take, nullptr);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
