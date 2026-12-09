import { useId } from 'react';

interface LogoMarkProps {
  size?: number;
  className?: string;
  /** Draws the official BitChord crimson-coral rounded squircle tile around the 3 chord waves. */
  badge?: boolean;
  /** Subtly animates the 3 BitChord chord waves while music is playing. */
  playing?: boolean;
}

/**
 * Official BitChord vector emblem (no embedded text):
 * - `badge={true}`: official `#FB5C74 -> #FA233B` squircle with 3 animated white chord waves.
 * - `badge={false}`: 3 transparent currentColor chord waves (`730x484`).
 */
export function LogoMark({ size = 28, className, badge = false, playing = false }: LogoMarkProps) {
  const gradId = useId();

  return (
    <span
      aria-hidden="true"
      data-playing={playing || undefined}
      className={`bc-logo-mark inline-flex shrink-0 items-center justify-center transition-[transform,filter] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        badge ? 'rounded-[22%] shadow-[0_6px_18px_rgba(250,35,59,0.28)]' : ''
      } ${className ?? ''}`}
      style={{ width: size, height: badge ? size : Math.round(size * (484 / 730)) }}
    >
      {badge ? (
        <svg viewBox="0 0 1024 1024" width="100%" height="100%" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id={gradId} x1="512" y1="0" x2="512" y2="1024" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FB5C74" />
              <stop offset="1" stopColor="#FA233B" />
            </linearGradient>
          </defs>
          <rect width="1024" height="1024" rx="224" fill={`url(#${gradId})`} />
          <path
            className="bc-wave bc-wave-1"
            d="M142.673 587.458C156.137 564.68 185.634 557.171 208.339 570.696H208.363C373.538 668.803 646.056 677.824 803.759 629.96C829.083 622.28 855.863 636.576 863.537 661.9C871.211 687.236 856.927 713.999 831.585 721.698C650.553 776.654 349.61 766.036 159.441 653.143C136.614 639.624 129.148 610.206 142.673 587.458Z"
            fill="white"
          />
          <path
            className="bc-wave bc-wave-2"
            d="M213.749 425.386C225.316 406.567 249.917 400.631 268.705 412.198C406.463 496.89 616.454 521.412 779.396 471.951C800.527 465.569 822.846 477.478 829.26 498.574C835.624 519.705 823.709 541.982 802.614 548.408C616.491 604.882 385.105 577.526 226.906 480.312C208.118 468.745 202.183 444.15 213.749 425.386Z"
            fill="white"
          />
          <path
            className="bc-wave bc-wave-3"
            d="M276.478 285.823C285.657 270.768 305.363 265.994 320.418 275.235C440.747 348.734 592.225 365.381 770.619 324.622C787.81 320.706 804.946 331.476 808.862 348.673C812.797 365.87 802.069 383.005 784.836 386.922C589.612 431.542 422.154 412.32 287.064 329.763C272.01 320.522 267.237 300.877 276.478 285.823Z"
            fill="white"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 730 484" width="100%" height="100%" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path
            className="bc-wave bc-wave-1"
            d="M6.73729 316.937C20.201 294.159 49.6986 286.649 72.4033 300.174H72.4277C237.603 398.282 510.121 407.302 667.823 359.439C693.147 351.759 719.927 366.055 727.602 391.378C735.276 416.715 720.992 443.477 695.649 451.176C514.618 506.132 213.674 495.514 23.5058 382.622C0.678772 369.103 -6.78757 339.685 6.73729 316.937Z"
            fill="currentColor"
          />
          <path
            className="bc-wave bc-wave-2"
            d="M77.8135 154.865C89.38 136.046 113.982 130.11 132.77 141.676C270.528 226.369 480.519 250.891 643.46 201.43C664.592 195.047 686.911 206.957 693.324 228.052C699.689 249.184 687.774 271.46 666.679 277.886C480.555 334.36 249.169 307.004 90.9707 209.79C72.1827 198.224 66.247 173.628 77.8135 154.865Z"
            fill="currentColor"
          />
          <path
            className="bc-wave bc-wave-3"
            d="M140.542 15.3012C149.722 0.246392 169.428 -4.52761 184.482 4.71335C304.811 78.2128 456.29 94.8593 634.684 54.101C651.874 50.1843 669.01 60.9551 672.927 78.1518C676.862 95.3486 666.134 112.484 648.9 116.401C453.677 161.021 286.219 141.799 151.129 59.2417C136.074 50.0006 131.301 30.3561 140.542 15.3012Z"
            fill="currentColor"
          />
        </svg>
      )}
    </span>
  );
}
