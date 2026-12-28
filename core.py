"""Device-independent, calibrated sensor input and two gain mappings."""
from __future__ import annotations
from collections import deque
from dataclasses import asdict, dataclass
from statistics import median, pstdev
from threading import RLock
from time import monotonic, time
import json
import math


@dataclass
class GainConfig:
    mapping: str = 'binary'
    fast_gain: float = 4.0
    max_gain: float = 4.0
    lift_on_mm: float = 6.0
    lift_off_mm: float = 3.0
    full_gain_mm: float = 20.0
    confirm_samples: int = 2
    median_window: int = 3
    stale_ms: int = 300
    min_distance_mm: float = 2.0
    max_distance_mm: float = 500.0

    def validate(self):
        for k, v in asdict(self).items():
            if k != 'mapping' and (isinstance(v, bool) or not isinstance(v, (float, int)) or not math.isfinite(v)):
                raise ValueError(f'{k}: finite number required')
        if self.mapping not in ('binary', 'continuous'): raise ValueError('Unknown mapping')
        if not 1 <= self.fast_gain <= 16 or not 1 <= self.max_gain <= 16: raise ValueError('Gain must be 1–16')
        if not 0 <= self.lift_off_mm < self.lift_on_mm <= 100: raise ValueError('Require off < on (0–100 mm)')
        if not self.lift_on_mm < self.full_gain_mm <= 200: raise ValueError('full_gain_mm must exceed lift_on_mm')
        if type(self.confirm_samples) is not int or not 1 <= self.confirm_samples <= 10: raise ValueError('confirm_samples must be 1–10')
        if self.median_window not in (1, 3, 5): raise ValueError('median_window must be 1, 3 or 5')
        if not 100 <= self.stale_ms <= 5000: raise ValueError('stale_ms must be 100–5000')
        if not 0 < self.min_distance_mm < self.max_distance_mm <= 5000: raise ValueError('Invalid sensor range')


def parse_distance_line(line):
    """Legacy DIST_MM/CM, bare number and JSON. Invalid device status is rejected."""
    try:
        text = line.strip()
        if not text or text.startswith('#'): return None
        if text.startswith('{'):
            obj = json.loads(text)
            if obj.get('valid') is False or obj.get('status', 'ok') not in ('ok', 0): return None
            val = obj.get('distance_mm', obj.get('mm'))
            if val is None: val = float(obj['distance_cm']) * 10
        else:
            parts = text.replace(':', ',').split(',')
            if len(parts) == 1: val = parts[0]
            elif len(parts) == 2 and parts[0].upper().strip() in ('DIST_MM', 'MM'): val = parts[1]
            elif len(parts) == 2 and parts[0].upper().strip() in ('DIST_CM', 'CM'): val = float(parts[1]) * 10
            else: return None
        if isinstance(val, bool): return None
        val = float(val)
        return val if math.isfinite(val) and val > 0 else None
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError):
        return None


def push_sensor_line(engine, line, source):
    """One framing contract for USB and BLE, including explicit sensor failure."""
    text = line.strip()
    error = None
    if text.startswith('INVALID,'):
        error = text[8:160] or 'Sensor invalid'
    elif text.startswith('{'):
        try:
            obj = json.loads(text)
            if isinstance(obj, dict) and (obj.get('valid') is False or obj.get('status', 'ok') not in ('ok', 0)):
                error = 'Sensor reported an invalid measurement'
        except (ValueError, TypeError):
            pass
    if error is not None:
        engine.invalidate(source, error)
        return False
    mm = parse_distance_line(text)
    return mm is not None and engine.push(mm, source)


class ScrollEngine:
    def __init__(self):
        self.lock = RLock()
        self.config = GainConfig()
        self.source = 'demo'
        self.demo_mm = 13.0
        self.rest_mm = self.raw_mm = self.filtered_mm = self.last_read_mono = None
        self.received_at = None
        self.sample_seq = 0
        self.lifted = False
        self.confirm = 0
        self.window = deque(maxlen=5)
        self.recent_raw = deque(maxlen=600)
        self.samples = deque(maxlen=1500)
        self.last_error = ''
        self.session_started = time()
        self.wheel_count = 0

    def _fresh(self):
        return self.last_read_mono is not None and (monotonic() - self.last_read_mono) * 1000 < self.config.stale_ms

    def push(self, mm, source):
        with self.lock:
            if source != self.source: return False
            if isinstance(mm, bool) or not isinstance(mm, (int, float)) or not math.isfinite(mm) or not self.config.min_distance_mm <= mm <= self.config.max_distance_mm:
                self.last_error = 'Invalid or out-of-range sensor distance'
                self.last_read_mono = None
                self.lifted = False
                self.window.clear()
                self.confirm = 0
                return False
            if not self._fresh():
                self.window.clear(); self.lifted = False; self.confirm = 0
            now = monotonic()
            self.raw_mm = float(mm)
            self.window.append(float(mm))
            self.filtered_mm = median(list(self.window)[-self.config.median_window:])
            self.last_read_mono, self.received_at = now, time()
            self.sample_seq += 1
            self.recent_raw.append((now, float(mm)))
            h = self._height()
            if self.rest_mm is not None:
                if self.lifted and h <= self.config.lift_off_mm:
                    self.lifted = False; self.confirm = 0
                elif not self.lifted:
                    self.confirm = self.confirm + 1 if h >= self.config.lift_on_mm else 0
                    if self.confirm >= self.config.confirm_samples: self.lifted = True
            self.last_error = ''
            self.samples.append({'t': self.received_at, 'distance_mm': mm, 'height_mm': h, 'gain': self._gain()})
            return True

    def change_source(self, source):
        if source not in ('serial', 'ble', 'demo', 'replay'): raise ValueError('Unknown source')
        with self.lock:
            self.source = source
            self.rest_mm = self.raw_mm = self.filtered_mm = self.last_read_mono = None
            self.lifted = False; self.confirm = 0
            self.window.clear(); self.recent_raw.clear(); self.samples.clear()
            self.last_error = ''

    def invalidate(self, source, error='Sensor unavailable'):
        with self.lock:
            if source != self.source: return
            self.last_read_mono = None
            self.lifted = False
            self.confirm = 0
            self.window.clear(); self.recent_raw.clear()
            self.last_error = str(error)[:160]

    def update_config(self, updates):
        with self.lock:
            values = asdict(self.config)
            if any(k not in values for k in updates): raise ValueError('Unknown setting')
            values.update(updates)
            new = GainConfig(**values); new.validate(); self.config = new
            self.lifted = False; self.confirm = 0

    def calibrate(self):
        with self.lock:
            if not self._fresh(): raise ValueError('수신이 끊겼습니다. 연결 상태를 확인하세요.')
            now = monotonic()
            recent = [(t, x) for t, x in self.recent_raw if now-t <= 1.5]
            if len(recent) < 10 or recent[-1][0] - recent[0][0] < .5:
                raise ValueError('마우스를 책상에 놓고 1초 이상 기다린 뒤 다시 보정하세요.')
            sigma = pstdev(x for _, x in recent)
            if sigma > 3: raise ValueError('거리 변화가 큽니다. 마우스를 내려놓고 다시 보정하세요.')
            self.rest_mm = round(median(x for _, x in recent), 3)
            self.lifted = False; self.confirm = 0
            return self.rest_mm, sigma

    def _height(self):
        return max(0., self.filtered_mm-self.rest_mm) if self.rest_mm is not None and self.filtered_mm is not None else 0.

    def _gain(self):
        if not self._fresh() or self.rest_mm is None: return 1.
        if self.config.mapping == 'binary': return self.config.fast_gain if self.lifted else 1.
        # Continuous has no binary activation gate: no 6-mm discontinuity.
        r = max(0., min(1., (self._height()-self.config.lift_off_mm)/(self.config.full_gain_mm-self.config.lift_off_mm)))
        return 1 + (self.config.max_gain-1)*r

    def current_gain(self):
        with self.lock: return self._gain()

    def note_wheel(self, delta, multiplier):
        with self.lock: self.wheel_count += 1

    def snapshot(self, include_samples=False):
        with self.lock:
            fresh = self._fresh()
            result = dict(source=self.source, configured=self.rest_mm is not None, rest_mm=self.rest_mm,
                          raw_mm=self.raw_mm, filtered_mm=self.filtered_mm, height_mm=self._height(),
                          gain=self._gain(), lifted=self.lifted and fresh, fresh=fresh, valid=fresh and not self.last_error,
                          age_ms=(monotonic()-self.last_read_mono)*1000 if self.last_read_mono else None,
                          received_at=self.received_at, sample_seq=self.sample_seq, settings=asdict(self.config),
                          wheel_events=self.wheel_count, error=self.last_error)
            if include_samples: result['samples'] = list(self.samples)
            return result
