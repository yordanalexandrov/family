import { formatDataAge } from '@family/shared';
import './OfflineNote.css';

interface OfflineNoteProps {
  /** Кога е взето показаното от устройството. */
  fetchedAt: Date;
  now: Date;
}

/** Жълтият надпис над данни, запазени на устройството: „Няма връзка със сървъра · данни от 25 мин“. */
export function OfflineNote({ fetchedAt, now }: OfflineNoteProps) {
  return (
    <p className="offline-note" role="status">
      Няма връзка със сървъра · данни {formatDataAge(fetchedAt, now)}
    </p>
  );
}
