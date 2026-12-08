import { ListMusic, Play } from 'lucide-react';
import { formatDuration, player } from '../hooks';
import { openQueueSheet, startQueue, useQueueView } from '../queueStore';

/** Home: what is lined up to listen to. Quiet when empty (one line to start one), a play button when there is something waiting. */
export function QueueCard() {
  const v = useQueueView();
  if (!v.ready) return null;
  const { summary } = v;
  const head = v.current && v.current.item.status === 'playing' ? v.current : v.next;
  if (summary.waiting === 0) {
    return (
      <button className="due-card queue-card empty" onClick={openQueueSheet}>
        <ListMusic size={22} aria-hidden />
        <span><strong>{summary.total > 0 ? 'Queue finished' : 'Listening queue'}</strong><small>{summary.total > 0 ? 'Review it or build a new one' : 'Line up what to hear next'}</small></span>
      </button>
    );
  }
  return (
    <div className="due-card queue-card">
      <button className="queue-card-main" onClick={openQueueSheet} aria-label={`Listening queue, ${summary.waiting} to go. Open it.`}>
        <ListMusic size={22} aria-hidden />
        <span><strong>{head ? head.title : 'Listening queue'}</strong><small>{summary.waiting} to go{summary.remainingSec > 0 ? ` · ${formatDuration(summary.remainingSec)}` : ''}</small></span>
      </button>
      <button className="btn small primary" onClick={() => { player.prime(); void startQueue(true); }} aria-label="Play the queue"><Play size={16} fill="currentColor" aria-hidden /> Play</button>
    </div>
  );
}
