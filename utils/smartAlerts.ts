import { Patient, PacStatus } from '../types';
import { localYmd, todayYmd } from './dates';
import { needsPac, pacStage } from './calculations';

export interface SmartAlert {
  type: 'critical' | 'warning' | 'info';
  message: string;
}

export function getSmartAlerts(patient: Patient): SmartAlert[] {
  const alerts: SmartAlert[] = [];
  const today    = todayYmd();
  const tomorrow = localYmd(new Date(Date.now() + 86_400_000));

  // Anything but Fit is not cleared. This used to skip Review and Unfit, and
  // to look only at `dos`, so a planned OT date (plannedDos) never warned.
  const notFit = needsPac(patient) && patient.pacStatus !== PacStatus.Fit;
  const otOn = (day: string) => patient.dos === day || patient.plannedDos === day;

  if (notFit && otOn(today))
    alerts.push({ type: 'critical', message: `Surgery TODAY — not cleared (${pacStage(patient)})` });
  else if (notFit && otOn(tomorrow))
    alerts.push({ type: 'warning', message: `Surgery tomorrow — not cleared (${pacStage(patient)})` });

  if ((patient.pod === 1 || patient.pod === 2) && patient.todos.some(t => !t.isDone))
    alerts.push({ type: 'warning', message: `POD ${patient.pod} — overdue orders` });

  // One length-of-stay alert per patient. From POD 7 the amber "extended stay"
  // alert replaces the POD 5 discharge-planning nudge: both used to show at
  // once, saying the same thing in two colours.
  if (patient.pod !== undefined && patient.pod >= 7)
    alerts.push({
      type: 'warning',
      message: patient.dischargeSummary
        ? `POD ${patient.pod} — extended stay, review needed`
        : `POD ${patient.pod} — extended stay. Review and plan discharge`,
    });
  else if (patient.pod !== undefined && patient.pod >= 5 && !patient.dischargeSummary)
    alerts.push({ type: 'info', message: `POD ${patient.pod} — consider discharge planning` });

  return alerts;
}
