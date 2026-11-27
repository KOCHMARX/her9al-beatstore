export type StepUpAction =
  | 'admin.role'
  | 'admin.release'
  | 'artist.rights'
  | 'payout'
  | 'download.master';

const OWNER_ADMIN_ACTIONS = new Set<StepUpAction>([
  'admin.role',
  'admin.release',
  'artist.rights',
  'payout',
]);

export function requiresStepUp(role: unknown, action: StepUpAction): boolean {
  return (role === 'owner' || role === 'admin') && OWNER_ADMIN_ACTIONS.has(action);
}

export function stepUpAllowed(input: {
  role: unknown;
  action: StepUpAction;
  factorVerified: boolean;
  stepUpTokenValid: boolean;
}): boolean {
  if (!requiresStepUp(input.role, input.action)) return true;
  return input.factorVerified === true && input.stepUpTokenValid === true;
}
