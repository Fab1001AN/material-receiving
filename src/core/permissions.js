/** Every permission, who has it by default, and how it reads in Settings. */
export const PERMISSIONS = [
  ['view_po', 'See purchase orders and receiving history', ['admin', 'team']],
  ['view_activity', 'See the activity log', ['admin', 'team']],
  ['receive', 'Receive materials', ['admin', 'team']],
  ['print', 'Print and reprint identification sheets', ['admin', 'team']],
  ['photo', 'Take and upload photos', ['admin', 'team']],
  ['move', 'Move materials', ['admin', 'team']],
  ['issue', 'Issue to production', ['admin', 'team']],
  ['problem', 'Report damaged, incorrect or held materials', ['admin', 'team']],
  ['location_status', 'Mark a location available or full', ['admin', 'team']],
  ['return', 'Return unused materials from production', ['admin']],
  ['resolve', 'Release holds and return materials to the supplier', ['admin']],
  ['correct', 'Correct inventory and receiving mistakes', ['admin']],
  ['po', 'Create, edit and import purchase orders', ['admin']],
  ['opening', 'Enter and import opening inventory', ['admin']],
  ['catalog', 'Manage locations and categories', ['admin']],
  ['admin', 'Manage employees, stations, links and settings', ['admin']],
].map(([code, label, roles]) => ({ code, label, roles }));

export function permissionsOf(user) {
  const over = user.permissions || {};
  return PERMISSIONS.filter(p => typeof over[p.code] === 'boolean' ? over[p.code] : p.roles.includes(user.role)).map(p => p.code);
}
