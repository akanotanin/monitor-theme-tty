#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""画主题自带的站标源图（preview-src/site-icon.png）：终端风的 `>_` prompt。

一块近黑的圆角方块 + 一道 #1F2937 描边 + 荧光绿的 `>` 与 `_`（就是 prompt 的样子）。
笔画是**方角**的（没有圆头）—— 等宽字符的墨迹本来就是方的，圆头会把它画成 UI 图标；
`>` 用一只单多边形（尖角是两条外沿的交点，内 V 干净无缺口），`_` 是与笔画同重量的
矩形块（终端里那截是光标位，不是细下划线）。`>_` 只用两笔：缩到 16px 的标签页
图标还认得出。生成之后用 tools/make_icons.py 出三份兜底文件。

跑法：uv run --with pillow python tools/make_site_icon.py
"""
import math
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "preview-src", "site-icon.png")

SIZE = 512
BG = (13, 20, 27, 255)      # #0d141b（卡片面）
LINE = (31, 41, 55, 255)    # #1f2937（描边）
GREEN = (74, 246, 38, 255)  # #4af626（荧光绿）

A = (112, 162)              # `>` 上臂起点
T = (246, 256)              # 尖
B = (112, 350)              # `>` 下臂终点
W = 56                      # 笔画重量
BAR = (262, 288, 406, 354)  # `_`：光标位的那截方杠（比笔画略高、略长，压住右下重心）

def _intersect(p, d, q, e):
    den = d[0] * e[1] - e[0] * d[1]
    t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den
    return (p[0] + t * d[0], p[1] + t * d[1])

def chevron_points(a, t, b, w):
    h = w / 2
    def unit(p, q):
        dx, dy = q[0] - p[0], q[1] - p[1]
        ln = math.hypot(dx, dy)
        return (dx / ln, dy / ln)
    u1, u2 = unit(a, t), unit(t, b)
    n1, n2 = (-u1[1], u1[0]), (-u2[1], u2[0])
    off = lambda p, n, s: (p[0] + n[0] * h * s, p[1] + n[1] * h * s)
    return [
        off(a, n1, 1),
        _intersect(off(a, n1, 1), u1, off(b, n2, 1), u2),
        off(b, n2, 1),
        off(b, n2, -1),
        _intersect(off(a, n1, -1), u1, off(b, n2, -1), u2),
        off(a, n1, -1),
    ]

def main() -> None:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 圆角方块：512 上取 96（≈3px @16px，方角里带一点圆，跟主题的 rounded 一档）
    d.rounded_rectangle([16, 16, SIZE - 16, SIZE - 16], radius=96, fill=BG, outline=LINE, width=16)
    d.polygon(chevron_points(A, T, B, W), fill=GREEN)
    d.rectangle(BAR, fill=GREEN)
    img.save(OUT)
    print("wrote", os.path.normpath(OUT), img.size)

if __name__ == "__main__":
    main()
