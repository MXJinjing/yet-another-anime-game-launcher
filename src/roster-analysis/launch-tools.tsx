export function RosterButton(props: {
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      class="hyp-launch-tool"
      type="button"
      aria-haspopup="dialog"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="m16 11 2 2 4-4" />
      </svg>
      <span class="hyp-launch-tool-label">{props.label}</span>
    </button>
  );
}
