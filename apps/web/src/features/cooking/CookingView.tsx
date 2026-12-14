import { cookingServings, type Recipe } from '@family/shared';
import { type ReactNode, useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { SHEET_WINDOW_QUERY } from '../../components/sheet-drag';
import { afterSheetClosed } from '../../components/sheet-history';
import { useMediaQuery } from '../../lib/use-media-query';
import { CookingFeedbackSheet } from '../recipes/CookingFeedbackSheet';
import { useAppliancePanel } from '../recipes/useAppliancePanel';
import { AskButton } from './AskButton';
import { type CookingProducts, productsLabel } from './CookingChecklist';
import {
  CookingIngredients,
  CookingIngredientsBody,
} from './CookingIngredients';
import { CookingLinkedRecipes } from './CookingLinkedRecipes';
import { CookingPreparation } from './CookingPreparation';
import { CookingQuestionSheet } from './CookingQuestionSheet';
import { CookingSteps } from './CookingSteps';
import {
  rememberLastCooking,
  useCookingProgress,
  useIngredientsOpen,
} from './cooking-memory';
import { ListenButton } from './ListeningControls';
import { ReadStepButton, ReadStepsToggle } from './ReadAloudControls';
import { findStepLines } from './step-ingredients';
import { useCookingChanges } from './use-cooking-changes';
import { useCookingListening } from './use-cooking-listening';
import { useCookingQuestions } from './use-cooking-questions';
import { useCookingReading, useReadNewAnswers } from './use-cooking-reading';
import './cooking.css';

interface CookingViewProps {
  recipe: Recipe;
  /** Порциите при влизане (напр. на ястието); без тях — порциите на рецептата. */
  servings?: number;
  /** Надписът за офлайн (`OfflineNote`), над стъпката. */
  notice?: ReactNode;
  /**
   * „Готово“ на последната стъпка и „Затвори“: връщане там, откъдето си влязъл. `onLeave` се вика точно преди
   * излизането (може и да не стане: потвърждението при работещ таймер).
   */
  onExit: (onLeave?: () => void) => void;
  /** Докосната свързана рецепта и порциите на екрана, за да са същите при връщане. */
  onOpenLinked: (id: string, servings: number) => void;
}

/**
 * Готвене (GLOSSARY). На широк екран колоната „Продукти“ е вляво, една стъпка вдясно; на тесен (телефон изправен)
 * стъпката е на целия екран, а продуктите са в лист отдолу зад бутона „Продукти (N)“. Границата е тази на листа:
 * от нея нагоре той е прозорец, не лист отдолу. Нищо не стига до сървъра: порциите и дали листът е отворен живеят
 * само на екрана, стъпката, отметките, броячите на компонентите, сменени на ръка, въпросите и приложените промени
 * за готвенето се помнят на устройството до края
 * на деня или до „Готово“, а дали колоната е отворена — на устройството. „Питай“ отваря листа „Въпрос“ (GLOSSARY:
 * Въпрос в Готвене); зададените въпроси и заявките им живеят тук, над листа: отговорът на чакащия се вижда при следващото
 * отваряне, а при „Чети стъпките“ се чете сам и при затворен лист.
 */
export function CookingView({
  recipe,
  servings,
  notice,
  onExit,
  onOpenLinked,
}: CookingViewProps) {
  const [shownServings, setShownServings] = useState(
    servings ?? recipe.servings,
  );
  const {
    step,
    setStep,
    used,
    toggleUsed,
    forgetUsed,
    prepared,
    togglePrepared,
    componentServings,
    setComponentServings,
    finish,
  } = useCookingProgress(recipe);
  // Броячите на компонентите: сменените на ръка, а непипнатите — цели партиди за порциите на екрана.
  const servingsOnScreen = cookingServings(
    recipe,
    shownServings,
    componentServings,
  );
  const changes = useCookingChanges(recipe, forgetUsed);
  const reading = useCookingReading(changes.steps, step);
  const listening = useCookingListening({
    stepCount: changes.steps.length,
    step,
    onStepChange: setStep,
    reading,
  });
  const [ingredientsOpen, setIngredientsOpen] = useIngredientsOpen();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const questions = useCookingQuestions(recipe.id);
  useReadNewAnswers(
    questions.results.map((result) => result.data),
    reading,
  );
  const appliance = useAppliancePanel(recipe.appliance);
  const wide = useMediaQuery(SHEET_WINDOW_QUERY, true);
  const products: CookingProducts = {
    lines: changes.lines,
    servings: servingsOnScreen,
    onServingsChange: setShownServings,
    components: recipe.components,
    onComponentServingsChange: setComponentServings,
    step,
    // Върху показаното: текстът на стъпката и редовете с приложените промени.
    stepLines: findStepLines(changes.steps[step]?.text ?? '', changes.lines),
    used,
    onToggleUsed: toggleUsed,
  };

  const linked = (
    <CookingLinkedRecipes
      recipes={recipe.linkedRecipes}
      onOpen={(id) => onOpenLinked(id, shownServings)}
    />
  );

  const steps = (
    <CookingSteps
      recipe={recipe}
      steps={changes.steps}
      notice={notice}
      step={step}
      onStepChange={setStep}
      onClose={() => onExit()}
      onDone={() => {
        rememberLastCooking(recipe.id, changes.applied);
        setFeedbackOpen(true);
      }}
      appliance={wide && appliance.badge}
      ask={<AskButton open={askOpen} onOpen={() => setAskOpen(true)} />}
      readStep={<ReadStepButton reading={reading} />}
      listen={<ListenButton listening={listening} />}
      readSteps={<ReadStepsToggle reading={reading} />}
      linked={wide && linked}
      preparation={
        <CookingPreparation
          preparation={recipe.preparation}
          prepared={prepared}
          onToggle={togglePrepared}
        />
      }
    />
  );

  // Въпросът е за стъпката, порциите (и броячите на компонентите) и приложените промени в момента на питането; „Опитай пак“ е за стъпката на
  // неуспешния (`useCookingQuestions`), с порциите и промените в момента.
  const questionSheet = askOpen && (
    <CookingQuestionSheet
      recipe={recipe}
      questions={questions}
      step={step}
      changes={changes}
      servings={servingsOnScreen}
      reading={reading}
      onAsk={(question, replaces) =>
        questions.ask(
          {
            question,
            step,
            servings: shownServings,
            // Броячите на компонентите на екрана: агентът вижда пестото за тях, и промяната е за тях.
            ...(recipe.components.length > 0
              ? { components: [...servingsOnScreen.components] }
              : {}),
            applied: changes.applied,
          },
          replaces,
        )
      }
      onClose={() => setAskOpen(false)}
    />
  );

  // „Готово“ отваря „Как мина?“; „Пропусни“ и пуснатата поправка излизат, а затвореният лист оставя в Готвене.
  const feedbackSheet = feedbackOpen && (
    <CookingFeedbackSheet
      recipe={recipe}
      onDone={() => {
        setFeedbackOpen(false);
        afterSheetClosed(() => onExit(finish));
      }}
      onClose={() => setFeedbackOpen(false)}
    />
  );

  if (!wide) {
    return (
      <main className="cooking cooking--narrow" aria-label={recipe.title}>
        <div className="cooking__top">
          <button
            type="button"
            className="button button--quiet cooking__ingredients-button"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(true)}
          >
            {productsLabel(products)}
          </button>
          {appliance.badge}
          {linked}
        </div>
        {steps}
        {sheetOpen && (
          <Sheet title="Продукти" onClose={() => setSheetOpen(false)}>
            <div className="sheet__section">
              <CookingIngredientsBody products={products} />
            </div>
          </Sheet>
        )}
        {appliance.panel}
        {questionSheet}
        {feedbackSheet}
      </main>
    );
  }

  return (
    <main
      className={`cooking${ingredientsOpen ? '' : ' cooking--closed'}`}
      aria-label={recipe.title}
    >
      <CookingIngredients
        products={products}
        open={ingredientsOpen}
        onOpenChange={setIngredientsOpen}
      />
      {steps}
      {appliance.panel}
      {questionSheet}
      {feedbackSheet}
    </main>
  );
}
