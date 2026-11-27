export type StatusLineVisibility = {
  path: boolean;
  branch: boolean;
  quota: boolean;
  hostHealth: boolean;
  position: boolean;
};

/**
 * Compact workspace chrome removes descriptive fields, not operational state.
 * Quota and host overload remain visible; the lower-priority detail text yields space to them.
 */
export function statusLineVisibility(compact: boolean): StatusLineVisibility {
  return {
    path: !compact,
    branch: !compact,
    quota: true,
    hostHealth: true,
    position: !compact,
  };
}
