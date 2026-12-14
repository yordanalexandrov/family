import { type ReactNode, useState } from 'react';
import { isInteractiveDevice, useDeviceMode } from '../../app/device-mode';
import { Sheet } from '../../components/Sheet';
import { useAppliances } from '../appliances/queries';
import { ApplianceBadge } from './ApplianceBadge';

/**
 * Уредът на рецептата (GLOSSARY: Уред): значката му и панелът с описанието и упътването, който тя отваря. Двете са
 * отделно, защото листът не стои до значката: в Готвене картата на стъпките би хванала плъзганията в него. Значката е
 * само текст, ако уредът няма нито описание, нито упътване, докато уредите не са прочетени и на TV, където няма
 * докосване. Рецепта без уред няма нито едно от двете.
 */
export function useAppliancePanel(name: string | null | undefined): {
  badge: ReactNode;
  panel: ReactNode;
} {
  const appliances = useAppliances();
  const interactive = isInteractiveDevice(useDeviceMode().mode);
  const [open, setOpen] = useState(false);
  if (!name) {
    return { badge: null, panel: null };
  }
  // Списъкът носи и изключените: рецептата остава за уреда си.
  const appliance = appliances.data?.find((a) => a.name === name);
  const { description = null, manual = null } = appliance ?? {};
  if (!interactive || (description === null && manual === null)) {
    return { badge: <ApplianceBadge name={name} />, panel: null };
  }
  return {
    badge: <ApplianceBadge name={name} onOpen={() => setOpen(true)} />,
    panel: open && (
      <Sheet title={name} onClose={() => setOpen(false)}>
        {description !== null && (
          <p className="appliance-panel__text">{description}</p>
        )}
        {manual !== null && (
          <section
            className="sheet__section"
            aria-labelledby="appliance-manual"
          >
            <h3 id="appliance-manual">Упътване</h3>
            <p className="appliance-panel__text">{manual}</p>
          </section>
        )}
      </Sheet>
    ),
  };
}
