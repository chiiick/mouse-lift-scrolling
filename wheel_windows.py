"""Windows native mouse-wheel interception via low-level mouse hook.

SAFETY: never changes pointer position, never moves or clicks mouse, and never
intercepts a wheel event unless gain is >1 and data are fresh & calibrated.
User must enable explicitly in dashboard; close app => hook removed.
"""
import ctypes
import sys
from threading import Thread, Event, RLock
from ctypes import wintypes

SUPPORTED = sys.platform == 'win32'

if SUPPORTED:
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    ULONG_PTR = ctypes.c_size_t
    LRESULT = ctypes.c_ssize_t
    WPARAM = wintypes.WPARAM
    LPARAM = wintypes.LPARAM
    WH_MOUSE_LL = 14
    WM_MOUSEWHEEL = 0x020A
    WM_QUIT = 0x0012
    HC_ACTION = 0
    INPUT_MOUSE = 0
    MOUSEEVENTF_WHEEL = 0x0800
    LLMHF_INJECTED = 0x00000001
    TAG = 0x4D4C5347

    class MSLLHOOKSTRUCT(ctypes.Structure):
        _fields_ = [('pt', wintypes.POINT), ('mouseData', wintypes.DWORD),
                    ('flags', wintypes.DWORD), ('time', wintypes.DWORD),
                    ('dwExtraInfo', ULONG_PTR)]

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [('dx', wintypes.LONG), ('dy', wintypes.LONG),
                    ('mouseData', wintypes.DWORD), ('dwFlags', wintypes.DWORD),
                    ('time', wintypes.DWORD), ('dwExtraInfo', ULONG_PTR)]

    class INPUT_UNION(ctypes.Union):
        _fields_ = [('mi', MOUSEINPUT)]

    class INPUT(ctypes.Structure):
        _anonymous_ = ('u',)
        _fields_ = [('type', wintypes.DWORD), ('u', INPUT_UNION)]

    HOOKPROC = ctypes.WINFUNCTYPE(LRESULT, ctypes.c_int, WPARAM, LPARAM)
    user32.SetWindowsHookExW.argtypes = [ctypes.c_int, HOOKPROC, wintypes.HINSTANCE, wintypes.DWORD]
    user32.SetWindowsHookExW.restype = wintypes.HHOOK
    user32.CallNextHookEx.argtypes = [wintypes.HHOOK, ctypes.c_int, WPARAM, LPARAM]
    user32.CallNextHookEx.restype = LRESULT
    user32.UnhookWindowsHookEx.argtypes = [wintypes.HHOOK]
    user32.UnhookWindowsHookEx.restype = wintypes.BOOL
    user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int]
    user32.SendInput.restype = wintypes.UINT
    user32.PostThreadMessageW.argtypes = [wintypes.DWORD, wintypes.UINT, WPARAM, LPARAM]
    user32.PostThreadMessageW.restype = wintypes.BOOL
    kernel32.GetCurrentThreadId.restype = wintypes.DWORD
    kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
    kernel32.GetModuleHandleW.restype = wintypes.HMODULE


class NativeWheelController:
    def __init__(self, engine):
        self.engine = engine
        self._lock = RLock()
        self._thread = None
        self._thread_id = None
        self._hook_handle = None
        self._proc = None
        self._ready = Event()
        self._error = ''
        self._enabled = False

    def snapshot(self):
        with self._lock:
            return {'supported': SUPPORTED, 'enabled': self._enabled, 'error': self._error}

    def enable(self):
        if not SUPPORTED:
            raise RuntimeError('Native wheel interception is only available on Windows')
        with self._lock:
            if self._enabled:
                return
            self._error = ''
            self._ready.clear()
            self._thread = Thread(target=self._message_loop, daemon=True, name='WindowsMouseHook')
            self._thread.start()
        if not self._ready.wait(timeout=2.5):
            raise RuntimeError('Windows hook initialization timed out')
        with self._lock:
            if not self._enabled:
                raise RuntimeError(self._error or 'Could not initialize Windows hook')

    def disable(self):
        if not SUPPORTED:
            return
        with self._lock:
            tid = self._thread_id
            thread = self._thread
        if tid:
            user32.PostThreadMessageW(tid, WM_QUIT, 0, 0)
        if thread and thread.is_alive():
            thread.join(timeout=2)
        with self._lock:
            self._enabled = False

    def _message_loop(self):
        self._thread_id = kernel32.GetCurrentThreadId()

        def proc(code, wp, lp):
            if code == HC_ACTION and wp == WM_MOUSEWHEEL:
                evt = ctypes.cast(lp, ctypes.POINTER(MSLLHOOKSTRUCT)).contents
                if evt.dwExtraInfo == TAG or evt.flags & LLMHF_INJECTED:
                    return user32.CallNextHookEx(None, code, wp, lp)
                raw_delta = ctypes.c_short((evt.mouseData >> 16) & 0xFFFF).value
                gain = self.engine.current_gain()
                self.engine.note_wheel(raw_delta, gain)
                if gain > 1.02 and raw_delta:
                    adjusted = max(-32000, min(32000, round(raw_delta * gain)))
                    inp = INPUT()
                    inp.type = INPUT_MOUSE
                    inp.mi = MOUSEINPUT(0, 0, ctypes.c_uint32(adjusted).value,
                                        MOUSEEVENTF_WHEEL, 0, TAG)
                    result = user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))
                    if result == 1:
                        return 1  # original event consumed only if synthetic injection succeeded
            return user32.CallNextHookEx(None, code, wp, lp)

        self._proc = HOOKPROC(proc)  # keep alive; otherwise callback could be GC'd
        hmod = kernel32.GetModuleHandleW(None)
        hook = user32.SetWindowsHookExW(WH_MOUSE_LL, self._proc, hmod, 0)
        if not hook:
            with self._lock:
                self._error = f'SetWindowsHookEx failed: {ctypes.get_last_error()}'
                self._enabled = False
            self._ready.set()
            return
        with self._lock:
            self._hook_handle = hook
            self._enabled = True
        self._ready.set()
        try:
            msg = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg), 0, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
        finally:
            user32.UnhookWindowsHookEx(hook)
            with self._lock:
                self._enabled = False
                self._hook_handle = None
                self._thread_id = None
            self._proc = None
