import { describe, expect, it } from 'vitest'
import {
  WORKBENCH_DEFAULT_WINDOW_HEIGHT,
  WORKBENCH_DEFAULT_WINDOW_WIDTH,
  WORKBENCH_DOCK_DEFAULT_HEIGHT,
  WORKBENCH_DOCK_MIN_HEIGHT,
  WORKBENCH_MIN_HEIGHT,
  WORKBENCH_MIN_WIDTH,
  WORKBENCH_TITLEBAR_HEIGHT,
  RESIZE_DIRECTIONS,
  anchorRectAtPointer,
  cascadeFloatingRect,
  clampDockHeight,
  clampFloatingRect,
  maxDockHeight,
  resizeFloatingRect,
  type WindowRect,
} from './workbenchGeometry'

const viewport = { width: 1200, height: 800 }

describe('clampFloatingRect', () => {
  it('enforces the minimum window size', () => {
    const result = clampFloatingRect({ x: 10, y: 10, width: 100, height: 50 }, viewport)

    expect(result).toEqual({
      x: 10,
      y: 10,
      width: WORKBENCH_MIN_WIDTH,
      height: WORKBENCH_MIN_HEIGHT,
    })
  })

  it('keeps at least the titlebar grab reachable when the rect sits off-screen', () => {
    const result = clampFloatingRect({ x: -2000, y: 2000, width: 400, height: 300 }, viewport)

    expect(result.x).toBe(96 - 400)
    expect(result.y).toBe(viewport.height - WORKBENCH_TITLEBAR_HEIGHT)
  })

  it('clamps a window wider than the viewport', () => {
    const result = clampFloatingRect({ x: 0, y: 0, width: 5000, height: 5000 }, viewport)

    expect(result.width).toBe(viewport.width)
    expect(result.height).toBe(viewport.height)
  })

  it('rounds every value to an integer', () => {
    const result = clampFloatingRect({ x: 1.6, y: 2.4, width: 400.5, height: 300.5 }, viewport)

    expect(Number.isInteger(result.x)).toBe(true)
    expect(Number.isInteger(result.y)).toBe(true)
    expect(Number.isInteger(result.width)).toBe(true)
    expect(Number.isInteger(result.height)).toBe(true)
  })
})

describe('resizeFloatingRect', () => {
  const start: WindowRect = { x: 100, y: 100, width: 400, height: 300 }

  it('exports the eight resize directions', () => {
    expect(RESIZE_DIRECTIONS).toHaveLength(8)
  })

  it('pins the right edge when dragging west', () => {
    const result = resizeFloatingRect(start, 'w', { dx: -50, dy: 0 }, viewport)

    expect(result.x).toBe(50)
    expect(result.width).toBe(450)
    expect(result.x + result.width).toBe(start.x + start.width)
  })

  it('pins the bottom edge when dragging north', () => {
    const result = resizeFloatingRect(start, 'n', { dx: 0, dy: -40 }, viewport)

    expect(result.y).toBe(60)
    expect(result.height).toBe(340)
    expect(result.y + result.height).toBe(start.y + start.height)
  })

  it('pins both opposite edges when dragging north-west', () => {
    const result = resizeFloatingRect(start, 'nw', { dx: -50, dy: -40 }, viewport)

    expect(result.x + result.width).toBe(start.x + start.width)
    expect(result.y + result.height).toBe(start.y + start.height)
    expect(result).toMatchObject({ x: 50, y: 60, width: 450, height: 340 })
  })

  it('clamps an east resize to the viewport', () => {
    const result = resizeFloatingRect(
      { x: 700, y: 100, width: 400, height: 300 },
      'e',
      { dx: 5000, dy: 0 },
      viewport,
    )

    expect(result.width).toBe(viewport.width - 700)
    expect(result.x).toBe(700)
  })

  it('clamps a south resize to the viewport', () => {
    const result = resizeFloatingRect(
      { x: 100, y: 500, width: 400, height: 240 },
      's',
      { dx: 0, dy: 5000 },
      viewport,
    )

    expect(result.height).toBe(viewport.height - 500)
    expect(result.y).toBe(500)
  })

  it('never shrinks below the minimum size in any direction', () => {
    for (const direction of RESIZE_DIRECTIONS) {
      const result = resizeFloatingRect(start, direction, { dx: -5000, dy: -5000 }, viewport)

      expect(result.width).toBeGreaterThanOrEqual(WORKBENCH_MIN_WIDTH)
      expect(result.height).toBeGreaterThanOrEqual(WORKBENCH_MIN_HEIGHT)
    }
  })

  it('keeps the opposite edge fixed for every resize direction', () => {
    const start: WindowRect = { x: 100, y: 100, width: 400, height: 300 }
    const delta = { dx: -30, dy: -30 }

    for (const direction of RESIZE_DIRECTIONS) {
      const result = resizeFloatingRect(start, direction, delta, viewport)

      if (direction.includes('e')) expect(result.x).toBe(start.x)
      if (direction.includes('w')) {
        expect(result.x + result.width).toBe(start.x + start.width)
      }
      if (direction.includes('n')) {
        expect(result.y + result.height).toBe(start.y + start.height)
      }
      if (direction.includes('s')) expect(result.y).toBe(start.y)
    }
  })

  it('leaves the untouched axis alone for a single-axis direction', () => {
    const result = resizeFloatingRect(start, 'e', { dx: 20, dy: 100 }, viewport)

    expect(result.y).toBe(start.y)
    expect(result.height).toBe(start.height)
  })
})

describe('cascadeFloatingRect', () => {
  it('sizes a default window and offsets it by the cascade step', () => {
    const result = cascadeFloatingRect([], viewport)

    expect(result).toEqual({
      x: 64,
      y: 48,
      width: WORKBENCH_DEFAULT_WINDOW_WIDTH,
      height: WORKBENCH_DEFAULT_WINDOW_HEIGHT,
    })
  })

  it('steps each additional window and wraps after eight', () => {
    const existing = Array.from({ length: 3 }, () => cascadeFloatingRect([], viewport))
    const third = cascadeFloatingRect(existing, viewport)
    const ninth = cascadeFloatingRect(Array.from({ length: 8 }, () => third), viewport)
    const first = cascadeFloatingRect([], viewport)

    expect(third.x).toBe(64 + 3 * 28)
    expect(third.y).toBe(48 + 3 * 28)
    expect(ninth.x).toBe(first.x)
    expect(ninth.y).toBe(first.y)
  })

  it('shrinks the default window on a small viewport', () => {
    const result = cascadeFloatingRect([], { width: 500, height: 400 })

    expect(result.width).toBe(500 - 64)
    expect(result.height).toBe(400 - 64)
  })
})

describe('anchorRectAtPointer', () => {
  it('centers the titlebar under the pointer and clamps the result', () => {
    const result = anchorRectAtPointer(
      { x: 600, y: 400 },
      { width: 720, height: 480 },
      viewport,
    )

    expect(result).toEqual({ x: 480, y: 386, width: 720, height: 480 })
  })
})

describe('dock height', () => {
  it('caps the dock so the main area keeps its minimum', () => {
    expect(maxDockHeight(800)).toBe(800 - 160)
    expect(maxDockHeight(200)).toBe(WORKBENCH_DOCK_MIN_HEIGHT)
  })

  it('clamps at both extremes and rounds', () => {
    expect(clampDockHeight(9999, 800)).toBe(maxDockHeight(800))
    expect(clampDockHeight(10, 800)).toBe(WORKBENCH_DOCK_MIN_HEIGHT)
    expect(clampDockHeight(240.6, 800)).toBe(241)
    expect(clampDockHeight(WORKBENCH_DOCK_DEFAULT_HEIGHT, 800)).toBe(
      WORKBENCH_DOCK_DEFAULT_HEIGHT,
    )
  })
})
