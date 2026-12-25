import { describe, it, expect, vi } from 'vitest'
import { createPopoutChannel } from '../src/channel'
import type { PopoutMessage } from '../src/channel'

// BroadcastChannel delivery is asynchronous even within a single process (it hops
// through the platform's message queue), so tests must yield back to the event loop
// before asserting a message has arrived.
function flush(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe('createPopoutChannel', () => {
  it('round-trips real messages both ways between two instances sharing a channel name', async () => {
    const parent = createPopoutChannel('rt-channel')
    const child = createPopoutChannel('rt-channel')
    const parentReceived: PopoutMessage[] = []
    const childReceived: PopoutMessage[] = []
    parent.onMessage((m) => parentReceived.push(m))
    child.onMessage((m) => childReceived.push(m))

    // child -> parent
    const readyMsg: PopoutMessage = { type: 'ready', instanceId: 'child-1' }
    child.send(readyMsg)
    await flush()
    expect(parentReceived).toEqual([readyMsg])
    expect(childReceived).toEqual([]) // BroadcastChannel never echoes back to the sender

    // parent -> child
    const popoutMsg: PopoutMessage = { type: 'popout', instanceId: 'child-1', config: { root: { type: 'stack', id: 's1' } } }
    parent.send(popoutMsg)
    await flush()
    expect(childReceived).toEqual([popoutMsg])

    parent.close()
    child.close()
  })

  it('a channel stops receiving once close() has been called, even though its peer keeps sending', async () => {
    const a = createPopoutChannel('rt-channel-close')
    const b = createPopoutChannel('rt-channel-close')
    const received: PopoutMessage[] = []
    b.onMessage((m) => received.push(m))

    b.close()
    a.send({ type: 'ready', instanceId: 'child-2' })
    await flush()

    expect(received).toEqual([])
    a.close()
  })

  it('channels created with different names do not deliver to each other (instance-scoped)', async () => {
    const a = createPopoutChannel('rt-channel-x')
    const b = createPopoutChannel('rt-channel-y')
    const received: PopoutMessage[] = []
    b.onMessage((m) => received.push(m))

    a.send({ type: 'ready', instanceId: 'child-3' })
    await flush()

    expect(received).toEqual([])
    a.close()
    b.close()
  })

  it('drops what is not a message of this protocol', async () => {
    const channel = createPopoutChannel('rt-shape')
    const received: PopoutMessage[] = []
    channel.onMessage((m) => received.push(m))
    const stranger = new BroadcastChannel('dk-popout-rt-shape')
    for (const junk of [null, 'text', 7, {}, { type: 'unknown' }]) stranger.postMessage(junk)
    stranger.postMessage({ type: 'ready', instanceId: 'x' })
    await flush(50)
    expect(received).toEqual([{ type: 'ready', instanceId: 'x' }])
    stranger.close()
    channel.close()
  })

  it('reaches a known window directly, and delivers an event that comes both ways once', async () => {
    const a = createPopoutChannel('rt-direct')
    const b = createPopoutChannel('rt-direct')
    const received: PopoutMessage[] = []
    b.onMessage((m) => received.push(m))
    // happy-dom has no window.origin, and one window only, which stands for the other one here.
    vi.stubGlobal('origin', window.location.origin)
    const postMessage = vi.spyOn(window, 'postMessage').mockImplementation(((data: unknown) => {
      window.dispatchEvent(new MessageEvent('message', { data, origin: window.origin, source: window as never }))
    }) as never)
    a.send({ type: 'ready', instanceId: 'x' }, window)
    expect(postMessage).toHaveBeenCalledTimes(1)
    expect(received).toEqual([{ type: 'ready', instanceId: 'x' }])

    a.send({ type: 'user', event: 'tick', data: 1 })
    await flush(50)
    expect(received.slice(1)).toMatchObject([{ type: 'user', event: 'tick', data: 1 }])

    window.dispatchEvent(new MessageEvent('message', { data: { channel: 'dk-popout-rt-direct', message: { type: 'ready', instanceId: 'evil' } }, origin: 'https://other.example' }))
    expect(received).toHaveLength(2)
    postMessage.mockRestore()
    vi.unstubAllGlobals()
    a.close()
    b.close()
  })
})
