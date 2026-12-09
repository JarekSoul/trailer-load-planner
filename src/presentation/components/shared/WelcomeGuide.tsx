import { useState } from 'react';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import type { AppTab } from './Layout';

const DISMISS_KEY = 'tlp_welcome_dismissed_v1';

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

const STEPS: Array<{ title: string; text: string; tab: AppTab; action: string }> = [
  {
    title: 'Carga los pedidos',
    text: 'Importa tu EDI (botón "Importar EDI" arriba) o agrega las líneas a mano en "Plan del día".',
    tab: 'daily-plan',
    action: 'Ir a Plan del día',
  },
  {
    title: 'Genera el plan',
    text: 'Con los pedidos cargados, genera el plan y revisa los camiones y tarimas.',
    tab: 'daily-plan',
    action: 'Ver plan',
  },
  {
    title: 'Descarga y documenta',
    text: 'Baja el plan del día, el resumen y la documentación (BOL, packing list, ASN).',
    tab: 'documentacion',
    action: 'Ir a Documentación',
  },
  {
    title: 'Respaldo automático',
    text: 'Elige una carpeta en "Historial": cada mes se guarda solo un respaldo y un Excel con los planes del día.',
    tab: 'historial',
    action: 'Ir a Historial',
  },
];

/**
 * Guía de bienvenida: solo aparece cuando la app está recién estrenada (sin pedidos, EDI ni plan)
 * y no se ha cerrado antes.
 */
export function WelcomeGuide({ onGo }: { onGo: (tab: AppTab) => void }) {
  const isEmpty = usePlanStore(
    (s) => s.orders.length === 0 && s.plan === null && s.ediTodayOrders.length === 0 && s.ediUpcomingDays.length === 0,
  );
  const [dismissed, setDismissed] = useState(wasDismissed);
  if (dismissed || !isEmpty) return null;

  const close = () => {
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* sin almacenamiento: solo se oculta esta vez */
    }
    setDismissed(true);
  };

  return (
    <section
      aria-label="Guía de inicio"
      className="mx-6 mb-4 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-slate-800 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">¡Bienvenido! Así se usa el planeador</h2>
          <p className="mt-0.5 text-xs text-slate-600">Todavía no hay pedidos cargados. Estos son los pasos para armar tu primer plan.</p>
        </div>
        <button
          type="button"
          onClick={close}
          className="cursor-pointer rounded-md border border-sky-300 bg-white px-2.5 py-1 text-xs font-semibold text-sky-800 hover:bg-sky-100"
        >
          Entendido, no mostrar más
        </button>
      </div>
      <ol className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((st, i) => (
          <li key={st.title} className="rounded-lg border border-sky-100 bg-white p-3">
            <p className="font-semibold text-slate-900">
              {i + 1}. {st.title}
            </p>
            <p className="mt-1 text-xs text-slate-600">{st.text}</p>
            <button
              type="button"
              onClick={() => onGo(st.tab)}
              className="mt-2 cursor-pointer text-xs font-semibold text-sky-700 underline hover:text-sky-900"
            >
              {st.action}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
