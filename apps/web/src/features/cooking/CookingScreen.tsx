import {
  useCanGoBack,
  useLocation,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from '@tanstack/react-router';
import { isPersonalDevice, useDeviceMode } from '../../app/device-mode';
import { useWakeLock } from '../../app/wake-lock';
import { ErrorBox } from '../../components/ErrorBox';
import { OfflineNote } from '../../components/OfflineNote';
import { Spinner } from '../../components/Spinner';
import { useNow } from '../../lib/use-now';
import { useRecipeAtHand } from '../recipes-at-hand/use-recipe-at-hand';
import { useLeaveCooking } from '../timers/use-leave-cooking';
import { CookingView } from './CookingView';

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** Готвене, отворено от „Върви с“ в Готвене на тази рецепта: предишният запис в историята е нейното. */
    cookingFrom?: string;
  }
}

export interface CookingSearch {
  /** Порциите при влизане, напр. на ястието от менюто; без тях се ползват порциите на рецептата. */
  servings?: number;
}

export function parseCookingSearch(
  search: Record<string, unknown>,
): CookingSearch {
  const servings = Number(search.servings);
  return Number.isInteger(servings) && servings >= 1 ? { servings } : {};
}

/** `/recipes/$id/cook`: Готвене (GLOSSARY) за рецептата. */
export function CookingScreen() {
  const { id } = useParams({ from: '/recipes/$id/cook' });
  const { servings } = useSearch({ from: '/recipes/$id/cook' });
  const recipe = useRecipeAtHand(id);
  const now = useNow(60_000);
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  // Телефон и браузър държат екрана включен само в Готвене; kiosk го държи навсякъде (RootLayout).
  const { mode } = useDeviceMode();
  useWakeLock(isPersonalDevice(mode));
  const { leave, confirmation } = useLeaveCooking();
  // „Готово“ връща там, откъдето си влязъл; без предишен екран (отворено по адрес) — към изгледа на рецептата. С
  // работещ таймер първо пита, а `onLeave` („Готово“ забравя напредъка) става чак при излизането.
  // Отворено от „Върви с“ връща в Готвене на другата рецепта: това не е излизане и не пита.
  const cookingFrom = useLocation({
    select: (location) => location.state.cookingFrom,
  });
  const exit = (onLeave?: () => void) => {
    const go = () => {
      onLeave?.();
      if (canGoBack) {
        router.history.back({ ignoreBlocker: true });
      } else {
        void navigate({
          to: '/recipes/$id',
          params: { id },
          replace: true,
          ignoreBlocker: true,
        });
      }
    };
    if (cookingFrom !== undefined && canGoBack) {
      go();
    } else {
      leave(go);
    }
  };
  // Порциите на екрана остават в адреса на този запис, за да ги върне и „назад“ на системата.
  const openLinked = async (linkedId: string, shownServings: number) => {
    // При взаимна връзка линкът към рецептата, от която идваме, е връщане: започнатото ѝ Готвене, не второ.
    if (linkedId === cookingFrom && canGoBack) {
      router.history.back();
      return;
    }
    await navigate({
      to: '/recipes/$id/cook',
      params: { id },
      search: { servings: shownServings },
      state: { cookingFrom },
      replace: true,
    });
    await navigate({
      to: '/recipes/$id/cook',
      params: { id: linkedId },
      state: { cookingFrom: id },
    });
  };

  if (recipe.status === 'pending') {
    return (
      <main className="screen">
        <Spinner />
      </main>
    );
  }
  if (recipe.status === 'error') {
    return (
      <main className="screen">
        <ErrorBox error={recipe.error} onRetry={recipe.retry} />
        {/* Готвене няма навигация на телефона и kiosk: без бутона няма път обратно. */}
        <button
          type="button"
          className="button button--quiet"
          onClick={() => exit()}
        >
          Затвори
        </button>
        {confirmation}
      </main>
    );
  }
  return (
    <>
      {/* Линк от „Върви с“ сменя рецептата на същия екран: напредъкът и порциите ѝ са нейни. */}
      <CookingView
        key={recipe.data.id}
        recipe={recipe.data}
        servings={servings}
        notice={
          recipe.status === 'offline' && (
            <OfflineNote fetchedAt={recipe.fetchedAt} now={now} />
          )
        }
        onExit={exit}
        onOpenLinked={(linkedId, shownServings) =>
          void openLinked(linkedId, shownServings)
        }
      />
      {confirmation}
    </>
  );
}
