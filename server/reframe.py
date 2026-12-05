"""Smooth a face track into a camera path for the face-follow export crop (render.py export, fit "face").

Adapted from openreel-video (MIT, Augani): packages/core/src/ai/subject-reframe.ts smoothSubjectPath.
A dead zone keeps the camera still while the face moves inside it; past it the camera eases toward the face with
a time constant. Median of three first, so one bad detection doesn't jerk the crop.

    pts = smooth_path([(t, (cx, cy, w, h) | None), ...], "default")   # -> [(t, x, y)] camera center, 0..1 source
"""

import math

# preset -> (time constant s, dead zone half width in normalized source units)
MOTION = {"slower": (1.2, 0.12), "default": (0.6, 0.07), "faster": (0.25, 0.03)}


def _dead(err, dz):
    return 0.0 if abs(err) <= dz else math.copysign(abs(err) - dz, err)


def smooth_path(samples, motion="default"):
    """samples: [(t, face box (cx, cy, w, h) or None)] sorted by t -> [(t, x, y)] camera center. Missing faces hold
    the last seen position (the first seen one before any), and no face at all centers the camera."""
    tau, dz = MOTION[motion]
    pts = [(b[0], b[1]) if b else None for _, b in samples]
    last = next((p for p in pts if p), (0.5, 0.5))
    filled = []
    for p in pts:
        last = p or last
        filled.append(last)
    med = lambda a, b, c: max(min(a, b), min(max(a, b), c))
    n = len(filled)
    robust = [tuple(med(filled[max(0, i - 1)][k], filled[i][k], filled[min(n - 1, i + 1)][k]) for k in (0, 1)) for i in range(n)]
    out, cam = [], robust[0] if robust else None
    for i, (t, _) in enumerate(samples):
        if i:
            a = 1 - math.exp(-max(1e-3, t - samples[i - 1][0]) / tau)
            cam = (cam[0] + _dead(robust[i][0] - cam[0], dz) * a, cam[1] + _dead(robust[i][1] - cam[1], dz) * a)
        out.append((t, cam[0], cam[1]))
    return out


if __name__ == "__main__":
    still = [(i / 3, (0.5 + 0.03 * (-1) ** i, 0.4, 0.2, 0.2)) for i in range(12)]  # jitter inside the dead zone
    assert len({x for _, x, _ in smooth_path(still)}) == 1, smooth_path(still)
    glitch = [(i / 3, (0.9, 0.4, 0.2, 0.2) if i == 5 else (0.3, 0.4, 0.2, 0.2)) for i in range(12)]
    assert all(abs(x - 0.3) < 1e-9 for _, x, _ in smooth_path(glitch))  # a one sample spike is dropped
    move = [(i / 3, (0.2 if i < 4 else 0.8, 0.4, 0.2, 0.2)) for i in range(20)]
    xs = [x for _, x, _ in smooth_path(move)]
    assert xs == sorted(xs) and 0.2 < xs[6] < 0.7 and xs[-1] > 0.7, xs  # eases over, stops at the dead zone edge
    fast = [x for _, x, _ in smooth_path(move, "faster")]
    assert fast[6] > xs[6], (fast, xs)
    assert smooth_path([(0, None), (1, (0.7, 0.3, 0.1, 0.1))])[0][1:] == (0.7, 0.3)
    assert smooth_path([(0, None)])[0][1:] == (0.5, 0.5) and smooth_path([]) == []
    print("reframe ok")
