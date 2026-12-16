"""The colours of the land in Moderno (the landcover tiles): bands of ground like a printed atlas, so plains,
hills, uplands, woods and sand are told apart at a glance, before any symbol or name."""
import cv2
import numpy as np

PLAIN = (229, 230, 196)  # pale straw green
LUSH = (211, 224, 176)  # along rivers and lakes, and around the woods
HILL = (220, 206, 156)  # ochre
UPLAND = (198, 174, 135)  # brown
ROCK = (204, 197, 187)
SNOW = (250, 250, 248)
WOODS = (183, 203, 138)
FOREST = (134, 171, 112)
SAND = (243, 221, 165)
MARSH = (163, 196, 172)


def smooth(t):
    return t * t * (3 - 2 * t)


def soft(m, sigma):
    return cv2.GaussianBlur(m.astype(np.float32), (0, 0), sigma)


def ramp(a, lo, hi):
    return smooth(np.clip((a - lo) / (hi - lo), 0, 1))


def paint(q, hills, mountains, peaks, forest, woods, desert, ice, swamp, water, grain):
    """RGB (float32) of the land. q: the height from the foothills (0) to the highest summits (1); hills,
    mountains, peaks, desert, ice: soft fields 0..1; forest, woods, swamp, water: masks; grain: noise 0..1
    that breaks the edges of the bands"""
    lc = np.empty((*q.shape, 3), np.float32)
    lc[:] = PLAIN

    def mix(w, c):
        nonlocal lc
        lc += (np.array(c, np.float32) - lc) * w[..., None]

    wobble = (grain - 0.5) * 0.3
    mix(np.clip(soft(water, 14) * 2.2 + soft(forest | woods, 22) * 0.8, 0, 1) * 0.85, LUSH)
    mix(ramp(hills + wobble, 0.3, 0.75) * 0.8, HILL)
    mix(ramp(np.maximum(mountains * 0.9, peaks) + wobble, 0.45, 0.95) * 0.75, HILL)
    mix(ramp(np.maximum(q * 1.5, peaks * 0.9) + wobble, 0.3, 0.85) * 0.9, UPLAND)
    mix(ramp(desert, 0.3, 0.8) * (1 - 0.6 * ramp(q, 0.15, 0.6)), SAND)
    mix(soft(woods, 4) * 0.85, WOODS)
    mix(soft(forest, 4) * 0.95, FOREST)
    mix(soft(swamp, 4) * 0.9, MARSH)
    mix(ramp(q, 0.5, 0.8) * 0.85, ROCK)
    mix(np.maximum(ramp(q, 0.8, 1), soft(ice > 0.5, 4)), SNOW)
    return lc
