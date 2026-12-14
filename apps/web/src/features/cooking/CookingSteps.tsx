import {
  type CookingStep,
  type Recipe,
  type RecipeStep,
  STEP_PHOTO_MAX_SIDE,
  stepPhotoUrl,
} from '@family/shared';
import { type CSSProperties, type ReactNode, useRef } from 'react';
import { ManualTimer } from '../timers/ManualTimer';
import { StepText } from '../timers/StepText';
import { TimerAlarms } from '../timers/TimerAlarms';
import { TimerStrip } from '../timers/TimerStrip';
import type { TimerSource } from '../timers/timer-store';
import { COOKING_TEXT_SIZES, useCookingTextSize } from './cooking-memory';

/** Толкова px хоризонтално плъзгане сменя стъпката. */
const SWIPE_MIN_PX = 50;

/** Ширините (`?w=`), от които браузърът избира снимката на стъпката по екрана си; най-широката е пазената снимка. */
const PHOTO_WIDTHS = [640, 1024, STEP_PHOTO_MAX_SIDE];

/**
 * Колко широка е снимката на екрана: на нисък (телефон легнал) тясна колона до текста, на широк (kiosk
 * хоризонтално) половината от стъпката до колоната „Продукти“, на тесен (телефон) цялата ширина над текста.
 * Границите са тези на `cooking.css` (`max-height: 32rem`) и на `CookingView` (`SHEET_WINDOW_QUERY`).
 */
const PHOTO_SIZES = '(max-height: 32rem) 40vw, (min-width: 48rem) 34vw, 100vw';

interface CookingStepsProps {
  /** Рецептата: откъде са таймерите, пуснати от текста. */
  recipe: Recipe;
  /**
   * Стъпките с приложените промени за готвенето (`useCookingChanges`): толкова, колкото са в рецептата, сменената със
   * знак „променено“; без тях — стъпките на рецептата.
   */
  steps?: readonly CookingStep<RecipeStep>[];
  /** Индексът на текущата стъпка, от 0. */
  step: number;
  onStepChange: (step: number) => void;
  /** „Затвори“ от всяка стъпка: излизане от Готвене. */
  onClose: () => void;
  /** „Готово“ на последната стъпка: Готвене е свършило. */
  onDone: () => void;
  /** Надписът за офлайн: под заглавната част, над подготовката. */
  notice?: ReactNode;
  /** Редът с подготовката (`CookingPreparation`): най-отгоре, над стъпката, на всяка стъпка. */
  preparation?: ReactNode;
  /** Значката на уреда на рецептата (`useAppliancePanel`): на широк екран, до „Стъпка X от N“. */
  appliance?: ReactNode;
  /** „Питай“ (`AskButton`): в инструментите горе, преди A−/A+. */
  ask?: ReactNode;
  /** 🔊 (`ReadStepButton`): в инструментите горе, между „Питай“ и A−/A+. */
  readStep?: ReactNode;
  /** 🎤 (`ListenButton`): в инструментите горе, след 🔊. */
  listen?: ReactNode;
  /** „Чети стъпките“ (`ReadStepsToggle`): под стъпката, вдясно от „⏱ Таймер“. */
  readSteps?: ReactNode;
  /** „Върви с“ (`CookingLinkedRecipes`): на широк екран, между „⏱ Таймер“ и „Чети стъпките“. */
  linked?: ReactNode;
}

/**
 * Стъпките на Готвене една по една: „‹ Стъпка X от N ›“ (на последната › е ✓ „Готово“) над лентата с таймерите и
 * едрия текст с A−/A+ (със снимката на стъпката, ако има), точки за прескачане и плъзгане наляво/надясно. Времената в
 * текста („15 мин“) са бутони, които пускат таймер, а „⏱ Таймер“ под стъпката — ръчен. Стъпка с нов текст от
 * приложена промяна за готвенето има знак „променено“ над текста.
 */
export function CookingSteps({
  recipe,
  steps = recipe.steps,
  step,
  onStepChange,
  onClose,
  onDone,
  notice,
  preparation,
  appliance,
  ask,
  readStep,
  listen,
  readSteps,
  linked,
}: CookingStepsProps) {
  const last = step === steps.length - 1;
  const current = steps[step];
  const photoId = current?.photoId;
  // Откъде са таймерите на стъпката (времената в текста и ръчният): за надписа им.
  const timerSource: TimerSource = {
    recipeId: recipe.id,
    recipeTitle: recipe.title,
    step,
  };
  const go = (to: number) => {
    if (to >= 0 && to < steps.length && to !== step) {
      onStepChange(to);
    }
  };
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [textSize, setTextSize] = useCookingTextSize();
  const sizeIndex = COOKING_TEXT_SIZES.indexOf(
    textSize as (typeof COOKING_TEXT_SIZES)[number],
  );
  return (
    <section
      className="cooking-steps"
      aria-label="Стъпки"
      onTouchStart={(event) => {
        const touch = event.touches[0];
        touchStart.current = touch
          ? { x: touch.clientX, y: touch.clientY }
          : null;
      }}
      onTouchEnd={(event) => {
        const start = touchStart.current;
        const touch = event.changedTouches[0];
        touchStart.current = null;
        if (!start || !touch) {
          return;
        }
        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;
        // Само ясно хоризонтален жест; вертикалният превърта дълга стъпка.
        if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) {
          go(dx < 0 ? step + 1 : step - 1);
        }
      }}
    >
      <header className="cooking-steps__head">
        <div className="cooking-steps__nav">
          <button
            type="button"
            className="button button--quiet cooking-steps__go"
            aria-label="Назад"
            disabled={step === 0}
            onClick={() => go(step - 1)}
          >
            ‹
          </button>
          <p className="cooking-steps__count">
            Стъпка {step + 1} от {steps.length}
          </p>
          {last ? (
            <button
              type="button"
              className="button cooking-steps__go"
              aria-label="Готово"
              onClick={onDone}
            >
              ✓
            </button>
          ) : (
            <button
              type="button"
              className="button cooking-steps__go"
              aria-label="Напред"
              onClick={() => go(step + 1)}
            >
              ›
            </button>
          )}
        </div>
        {appliance}
        <div className="cooking-steps__tools">
          {ask}
          {readStep}
          {listen}
          <button
            type="button"
            className="button button--quiet cooking-steps__size"
            aria-label="По-дребен текст"
            disabled={sizeIndex <= 0}
            onClick={() =>
              setTextSize(COOKING_TEXT_SIZES[sizeIndex - 1] ?? textSize)
            }
          >
            A−
          </button>
          <button
            type="button"
            className="button button--quiet cooking-steps__size"
            aria-label="По-едър текст"
            disabled={sizeIndex >= COOKING_TEXT_SIZES.length - 1}
            onClick={() =>
              setTextSize(COOKING_TEXT_SIZES[sizeIndex + 1] ?? textSize)
            }
          >
            A+
          </button>
          <button
            type="button"
            className="button button--quiet"
            onClick={onClose}
          >
            Затвори
          </button>
        </div>
      </header>
      {notice}
      {preparation}
      {/* Банерите, лентата и текстът: средата на картата, която превърта сама, ако не се събират, вместо да расте. */}
      <div className="cooking-steps__main">
        <TimerAlarms recipeId={recipe.id} />
        <TimerStrip recipeId={recipe.id} />
        <div
          className={`cooking-steps__body${photoId ? ' cooking-steps__body--photo' : ''}`}
          style={{ '--cooking-text-scale': textSize } as CSSProperties}
        >
          {photoId && (
            <img
              // Новата стъпка не показва старата снимка, докато своята се зарежда.
              key={photoId}
              className="cooking-steps__photo"
              src={stepPhotoUrl(photoId, PHOTO_WIDTHS[1])}
              srcSet={PHOTO_WIDTHS.map(
                (width) => `${stepPhotoUrl(photoId, width)} ${width}w`,
              ).join(', ')}
              sizes={PHOTO_SIZES}
              alt={`Снимката на стъпка ${step + 1}`}
              decoding="async"
            />
          )}
          {/* `key` по стъпката: нова стъпка е нов елемент, така че дълга стъпка не наследява превъртането на предишната. */}
          <p key={step} className="cooking-steps__text">
            {current?.changed && (
              <span className="cooking-steps__mark">променено </span>
            )}
            {current && <StepText text={current.text} source={timerSource} />}
          </p>
        </div>
      </div>
      <div className="cooking-steps__foot">
        <ManualTimer source={timerSource} />
        {linked}
        {readSteps}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: група бутони, не полета на форма; fieldset носи рамка и min-content ширина. */}
      <div className="cooking-steps__dots" role="group" aria-label="Към стъпка">
        {steps.map((_, index) => (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: стъпките нямат id, а редът им е смисълът.
            key={index}
            type="button"
            className="cooking-steps__dot"
            aria-label={`Стъпка ${index + 1}`}
            aria-current={index === step ? 'step' : undefined}
            onClick={() => go(index)}
          />
        ))}
      </div>
    </section>
  );
}
