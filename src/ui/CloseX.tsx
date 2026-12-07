/** The ✕ in the top corner of a sheet that can be dismissed. It stays in view while the sheet
 *  scrolls, so there is always a way out without hunting for the button at the bottom. */
export function CloseX({ onClose, label = 'Close' }: { onClose: () => void; label?: string }): React.JSX.Element {
  return (
    <button type="button" className="xclose" aria-label={label} title={label} onClick={onClose}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>
    </button>
  );
}
