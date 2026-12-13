import { ApiError } from '../api/client';
import { loginHref } from '../lib/login';
import './ErrorBox.css';

interface ErrorBoxProps {
  error: unknown;
  onRetry?: () => void;
}

const SESSION_EXPIRED_MESSAGE = 'Сесията е изтекла, влез отново';

/** Какво вижда човекът: 401 = изтекла Access сесия, друго от api = неговото message. */
function describeError(error: unknown): {
  message: string;
  sessionExpired: boolean;
} {
  if (error instanceof ApiError) {
    if (error.isSessionExpired()) {
      return { message: SESSION_EXPIRED_MESSAGE, sessionExpired: true };
    }
    return { message: error.message, sessionExpired: false };
  }
  return { message: 'Няма връзка със сървъра', sessionExpired: false };
}

export function ErrorBox({ error, onRetry }: ErrorBoxProps) {
  const { message, sessionExpired } = describeError(error);
  return (
    <div className="error-box" role="alert">
      <p className="error-box__message">{message}</p>
      {sessionExpired ? (
        <a className="button" href={loginHref()}>
          Влез
        </a>
      ) : (
        onRetry && (
          <button type="button" className="button" onClick={onRetry}>
            Опитай пак
          </button>
        )
      )}
    </div>
  );
}
