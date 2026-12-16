// A viewer's word on whether it is shown reaches each of its streams of the chat. Its id is random
// per read, so only the client that opened the streams can name them.
// Reports can arrive out of order (a remote desktop's calls take separate sockets), so each carries
// the viewer's sequence and an older one than a stream last took is ignored.
type SequencedBooleanStream = { set: (value: boolean) => void; seq: number }

export function createSequencedBooleanSubscriptionRegistry() {
  const entries = new Map<string, Set<SequencedBooleanStream>>()
  return {
    key: (sessionId: string, viewerId: string): string => `${sessionId}:${viewerId}`,
    register: (key: string, seq: number, set: (value: boolean) => void): (() => void) => {
      const streams = entries.get(key) ?? new Set<SequencedBooleanStream>()
      const stream = { set, seq }
      streams.add(stream)
      entries.set(key, streams)
      return () => {
        streams.delete(stream)
        if (streams.size === 0 && entries.get(key) === streams) {
          entries.delete(key)
        }
      }
    },
    set: (key: string, value: boolean, seq: number): void => {
      entries.get(key)?.forEach((stream) => {
        if (seq > stream.seq) {
          stream.seq = seq
          stream.set(value)
        }
      })
    }
  }
}

const liveTextViewers = createSequencedBooleanSubscriptionRegistry()

export const liveTextViewerKey = liveTextViewers.key

/** Registers one stream's setter under its viewer, from the report its open carried, until the
 *  stream closes. */
export const registerLiveTextViewer = liveTextViewers.register

/** A viewer says it is shown or hidden; a viewer with no open stream has nothing to change. */
export const setLiveTextViewerShown = liveTextViewers.set
