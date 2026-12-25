import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type {
  DropPosition, LayoutCommand, LayoutConfig, LayoutEngine, PanelNodeConfig,
} from '@dockista/core'
import { createAnnouncer } from '../src/announcer'
import type { Announcer, AnnouncerOptions } from '../src/announcer'

const panel = (id: string): PanelNodeConfig =>
  ({ type: 'panel', id, panelType: 'type', title: id.toUpperCase() })
const add = (targetId: string, id: string): LayoutCommand =>
  ({ type: 'addPanel', targetId, position: 'tab', panel: panel(id) })
const close = (nodeId: string): LayoutCommand => ({ type: 'removeNode', nodeId })
const move = (sourceId: string, targetId: string, position: DropPosition = 'tab'): LayoutCommand =>
  ({ type: 'moveNode', sourceId, targetId, position })

// Two stacks, "1" with A and B (A is open) and "2" with C and D (D is open). The ids look
// like indexes on purpose.
const config: LayoutConfig = {
  root: {
    type: 'row',
    id: 'row',
    children: [
      { type: 'stack', id: '1', children: [panel('a'), panel('b')] },
      { type: 'stack', id: '2', activeIndex: 1, children: [panel('c'), panel('d')] },
    ],
  },
}

let root: HTMLElement
let engine: LayoutEngine
let announcer: Announcer

const region = (role: 'status' | 'alert'): HTMLElement =>
  root.querySelector<HTMLElement>(`[role="${role}"]`)!

function start(options?: AnnouncerOptions, layout: LayoutConfig = config): void {
  engine = createLayoutEngine(layout)
  announcer = createAnnouncer(root, engine, options)
}

/** Runs the commands in one flush and returns what was said, or '' for nothing. */
function said(...commands: LayoutCommand[]): string {
  region('status').textContent = ''
  for (const command of commands) engine.dispatch(command)
  engine.flush()
  return region('status').textContent!
}

beforeEach(() => {
  root = document.createElement('div')
  document.body.replaceChildren(root)
})

afterEach(() => {
  announcer.destroy()
  engine.destroy()
  vi.restoreAllMocks()
})

describe('live regions', () => {
  it('exist empty and hidden before there is anything to say', () => {
    start()
    for (const el of [region('status'), region('alert')]) {
      expect(el.parentNode).toBe(root)
      expect(el.textContent).toBe('')
      expect(el.style.position).toBe('absolute')
      expect(el.style.overflow).toBe('hidden')
      // Either would hide the region from screen readers too.
      expect(el.style.display).not.toBe('none')
      expect(el.style.visibility).not.toBe('hidden')
    }
  })

  it('take messages from outside, polite by default', () => {
    start()
    announcer.say('Pick a target')
    expect(region('status').textContent).toBe('Pick a target')
    expect(region('alert').textContent).toBe('')
    announcer.say('Not allowed', 'assertive')
    expect(region('alert').textContent).toBe('Not allowed')
    expect(region('status').textContent).toBe('Pick a target')
  })

  it('change for every message, even if it is the same as the last one', () => {
    start()
    const texts = [1, 2, 3].map(() => {
      announcer.say('Closed A')
      return region('status').textContent!
    })
    expect(texts[1]).not.toBe(texts[0])
    expect(texts[2]).not.toBe(texts[1])
    expect(texts.map((t) => t.trim())).toEqual(['Closed A', 'Closed A', 'Closed A'])
  })

  it('are gone after destroy, and nothing is said any more', () => {
    const closed = vi.fn(() => 'x')
    start({ messages: { closed } })
    announcer.destroy()
    expect(root.childElementCount).toBe(0)
    engine.dispatch(close('a'))
    engine.flush()
    expect(closed).not.toHaveBeenCalled()
  })
})

describe('what is said', () => {
  it('opened, with the panel type if there is no title', () => {
    start()
    expect(said(add('1', 'e'))).toBe('Opened E')
    const untitled = { panelType: 'chart', title: '' }
    expect(said(
      { type: 'addPanel', targetId: '1', position: 'left', panel: untitled },
    )).toBe('Opened chart')
  })

  it.each([
    [1, 'Closed A'],
    [3, 'Closed A, B, C'],
    [4, 'Closed A, B, C +1'],
    [5, 'Closed A, B, C +2'],
  ])('closed, with at most three titles (%i)', (count, message) => {
    const children = ['a', 'b', 'c', 'd', 'e'].slice(0, count).map(panel)
    start({}, { root: { type: 'stack', id: 's', children } })
    expect(said(close('s'))).toBe(message)
  })

  it('maximized and restored', () => {
    start()
    expect(said({ type: 'maximize', nodeId: '2' })).toBe('Maximized D')
    // Straight from one to the other: nothing was restored in between.
    expect(said({ type: 'maximize', nodeId: '1' })).toBe('Maximized A')
    expect(said({ type: 'restore' })).toBe('Restored')
  })

  it('one message for all changes of a flush', () => {
    start()
    const writes = vi.spyOn(region('status'), 'textContent', 'set')
    expect(said(
      add('1', 'e'), close('a'), move('c', '1'), { type: 'maximize', nodeId: '2' },
    )).toBe('Closed A. Opened E. Moved C to A. Maximized D')
    // The first one is the reset in said().
    expect(writes).toHaveBeenCalledTimes(2)
  })

  it('nothing for changes that cancel each other out', () => {
    start()
    expect(said(
      add('1', 'e'),
      close('e'),
      { type: 'maximize', nodeId: '1' },
      { type: 'restore' },
    )).toBe('')
  })
})

describe('moved', () => {
  it('names the tab that was open in the target', () => {
    start()
    expect(said(move('a', '2'))).toBe('Moved A to D')
    // The last tab leaves, and its stack with it.
    expect(said(move('b', 'c'))).toBe('Moved B to A')
  })

  it('names it also for a lone panel, which has no stack to leave', () => {
    const root = { type: 'stack' as const, id: 'f', children: [panel('x')] }
    start({}, { root: panel('a'), floating: [{ root }] })
    expect(said(move('a', 'f'))).toBe('Moved A to X')
  })

  it('names no target for a new place', () => {
    start()
    expect(said(move('a', '2', 'bottom'))).toBe('Moved A')
    expect(said(
      { type: 'moveNode', sourceId: 'd', targetId: '2', position: 'tab', index: 0 },
    )).toBe('Moved D')
    expect(said({ type: 'floatNode', nodeId: 'b' })).toBe('Moved B')
    expect(said({ type: 'moveToEdge', nodeId: 'b', edge: 'left' })).toBe('Moved B')
  })

  it('names all panels of a stack that keeps its id, but not its neighbours', () => {
    start()
    expect(said(move('2', '1', 'left'))).toBe('Moved C, D')
    expect(said(move('1', '2', 'top'))).toBe('Moved A, B')
    expect(said({ type: 'floatNode', nodeId: '1' })).toBe('Moved A, B')
    expect(said(move('2', '1', 'right'))).toBe('Moved C, D')
    // Out of one floating group into another.
    expect(said({ type: 'floatNode', nodeId: '2' })).toBe('Moved C, D')
  })

  it('names a tab group', () => {
    start()
    said({ type: 'groupPanels', panelIds: ['a'], group: { id: 'g' } })
    expect(said(move('g', '1'))).toBe('Moved A')
    expect(said(move('g', '2'))).toBe('Moved A to D')
  })

  it('names a tab group that was created just before', () => {
    start()
    expect(said(
      { type: 'groupPanels', panelIds: ['a'], group: { id: 'g' } },
      move('g', '1'),
    )).toBe('Moved A')
  })

  it('names a tab that gets another place on its edge', () => {
    start()
    said({ type: 'moveToEdge', nodeId: '1', edge: 'left' })
    expect(said({ type: 'moveToEdge', nodeId: 'b', edge: 'left', index: 0 })).toBe('Moved B')
  })

  it('names a floating group that has the id "left" and goes to the left edge', () => {
    const root = { type: 'stack' as const, id: 'f', children: [panel('x')] }
    start({}, { ...config, floating: [{ id: 'left', root }] })
    expect(said({ type: 'moveToEdge', nodeId: 'f', edge: 'left' })).toBe('Moved X')
  })

  it('one part per target', () => {
    start()
    expect(said(
      move('a', '2'),
      move('c', '1'),
      move('b', '2'),
    )).toBe('Moved A, B to D. Moved C to A')
  })

  it('also when it is undone', () => {
    start()
    const before = engine.getState()
    said({ type: 'floatNode', nodeId: '1' }, close('c'))
    expect(said({ type: 'restoreLayout', state: before })).toBe('Opened C. Moved A, B')
  })

  it('for a panel that goes to another window, because it is not closed', () => {
    start()
    expect(said({ type: 'detachNode', nodeId: 'a' })).toBe('Moved A')
    expect(said({ type: 'detachNode', nodeId: '2' }, close('b'))).toBe('Closed B. Moved C, D')
  })

  it('not for a lone panel that gets a neighbour', () => {
    start({}, { root: panel('a') })
    expect(said(
      { type: 'addPanel', targetId: 'a', position: 'right', panel: panel('b') },
    )).toBe('Opened B')
  })
})

describe('silence', () => {
  it.each<[string, LayoutCommand[]]>([
    ['a loaded layout', [{ type: 'loadLayout', config: { root: panel('z') } }]],
    ['a loaded layout with more commands in the same flush', [
      close('a'),
      { type: 'loadLayout', config },
      { type: 'maximize', nodeId: '1' },
    ]],
    ['a title', [{ type: 'setPanelTitle', nodeId: 'a', title: 'New' }]],
    ['panel state', [{ type: 'setPanelState', nodeId: 'a', state: { x: 1 } }]],
    ['resizing', [{ type: 'resizeNode', nodeId: 'row', sizes: [1, 3] }]],
    ['a tab switch', [{ type: 'setActivePanel', stackId: '1', panelId: 'b' }]],
    ['a tab dropped where it was', [move('b', '1')]],
    ['the focus', [{ type: 'focusPanel', nodeId: 'a' }]],
    ['settings', [{ type: 'setSettings', settings: { locked: true } }]],
  ])('for %s', (_name, commands) => {
    start()
    const before = engine.getState()
    expect(said(...commands)).toBe('')
    expect(engine.getState()).not.toBe(before)
  })

  it('for moving, resizing and raising a floating group', () => {
    start()
    said({ type: 'floatNode', nodeId: '1' }, { type: 'floatNode', nodeId: 'c' })
    const [{ id }] = engine.getState().floating
    expect(said({ type: 'setFloatingBounds', groupId: id, bounds: { x: 5, width: 500 } })).toBe('')
    expect(said({ type: 'floatNode', nodeId: '1', bounds: { x: 50 } })).toBe('')
    expect(engine.getState().floating[1].id).toBe(id)
  })

  it('starts from the loaded layout again', () => {
    start()
    const children = [panel('y'), panel('z')]
    said({ type: 'loadLayout', config: { root: { type: 'stack', id: 's', children } } })
    expect(said(close('z'))).toBe('Closed Z')
  })

  it('does not cover what happened before the announcer existed', () => {
    engine = createLayoutEngine(config)
    engine.dispatch(move('1', '2', 'bottom'))
    announcer = createAnnouncer(root, engine)
    expect(said()).toBe('')
  })
})

describe('options', () => {
  it('replaces single messages, and an empty one is not said', () => {
    const moved = (title: string, to: string): string => `${title} -> ${to}`
    start({ messages: { moved, closed: () => '', maximized: undefined } })
    expect(said(move('a', '2'))).toBe('A -> D')
    expect(said(close('a'))).toBe('')
    expect(said(close('b'), { type: 'maximize', nodeId: '2' })).toBe('Maximized D')
  })

  it('survives a message function that throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    start({ messages: { closed: () => { throw new Error('boom') } } })
    expect(said(close('a'), { type: 'maximize', nodeId: '2' })).toBe('Maximized D')
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[dockista]'), expect.any(Error))
  })

  it('hands everything to the live region of the app', () => {
    const announce = vi.fn()
    start({ announce })
    expect(root.childElementCount).toBe(0)
    engine.dispatch(close('a'))
    engine.flush()
    announcer.say('Not allowed', 'assertive')
    announcer.say('')
    expect(announce.mock.calls).toEqual([['Closed A', 'polite'], ['Not allowed', 'assertive']])
  })

  it('survives an announce callback that throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const announce = vi.fn(() => { throw new Error('boom') })
    start({ announce })
    expect(() => announcer.say('x')).not.toThrow()
    expect(() => announcer.say('y')).not.toThrow()
    expect(announce).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[dockista]'), expect.any(Error))
  })
})
