import { ArrowLeftIcon } from '@phosphor-icons/react/dist/ssr/ArrowLeft';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/ssr/ArrowRight';
import { ArrowUpIcon } from '@phosphor-icons/react/dist/ssr/ArrowUp';
import { BellSimpleIcon } from '@phosphor-icons/react/dist/ssr/BellSimple';
import { CheckCircleIcon } from '@phosphor-icons/react/dist/ssr/CheckCircle';
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/ssr/DownloadSimple';
import { FileAudioIcon } from '@phosphor-icons/react/dist/ssr/FileAudio';
import { FileTextIcon } from '@phosphor-icons/react/dist/ssr/FileText';
import { GearSixIcon } from '@phosphor-icons/react/dist/ssr/GearSix';
import { HouseIcon } from '@phosphor-icons/react/dist/ssr/House';
import { MicrophoneIcon } from '@phosphor-icons/react/dist/ssr/Microphone';
import { MonitorIcon } from '@phosphor-icons/react/dist/ssr/Monitor';
import { MoonIcon } from '@phosphor-icons/react/dist/ssr/Moon';
import { PauseIcon } from '@phosphor-icons/react/dist/ssr/Pause';
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/ssr/PencilSimple';
import { PlayIcon } from '@phosphor-icons/react/dist/ssr/Play';
import { PlusIcon } from '@phosphor-icons/react/dist/ssr/Plus';
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/ssr/ShieldCheck';
import { SignOutIcon } from '@phosphor-icons/react/dist/ssr/SignOut';
import { StopIcon } from '@phosphor-icons/react/dist/ssr/Stop';
import { SunIcon } from '@phosphor-icons/react/dist/ssr/Sun';
import { UploadSimpleIcon } from '@phosphor-icons/react/dist/ssr/UploadSimple';
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/ssr/MagnifyingGlass';
import { ShareNetworkIcon } from '@phosphor-icons/react/dist/ssr/ShareNetwork';
import { ClockIcon } from '@phosphor-icons/react/dist/ssr/Clock';
import { CalendarBlankIcon } from '@phosphor-icons/react/dist/ssr/CalendarBlank';
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/ssr/SidebarSimple';
import { SparkleIcon } from '@phosphor-icons/react/dist/ssr/Sparkle';
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/ssr/ArrowSquareOut';
import { CaretDownIcon } from '@phosphor-icons/react/dist/ssr/CaretDown';
import { WaveformIcon } from '@phosphor-icons/react/dist/ssr/Waveform';
import { XIcon } from '@phosphor-icons/react/dist/ssr/X';
import { CornersOutIcon } from '@phosphor-icons/react/dist/ssr/CornersOut';
import { BookOpenIcon } from '@phosphor-icons/react/dist/ssr/BookOpen';
import { CopyIcon } from '@phosphor-icons/react/dist/ssr/Copy';
import { TrashIcon } from '@phosphor-icons/react/dist/ssr/Trash';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/ssr/ArrowsClockwise';
const icons = {
  back: ArrowLeftIcon,
  forward: ArrowRightIcon,
  merge: ArrowUpIcon,
  notification: BellSimpleIcon,
  check: CheckCircleIcon,
  download: DownloadSimpleIcon,
  recording: FileAudioIcon,
  note: FileTextIcon,
  settings: GearSixIcon,
  home: HouseIcon,
  microphone: MicrophoneIcon,
  system: MonitorIcon,
  dark: MoonIcon,
  pause: PauseIcon,
  edit: PencilSimpleIcon,
  play: PlayIcon,
  plus: PlusIcon,
  admin: ShieldCheckIcon,
  logout: SignOutIcon,
  light: SunIcon,
  search: MagnifyingGlassIcon,
  share: ShareNetworkIcon,
  clock: ClockIcon,
  calendar: CalendarBlankIcon,
  panel: SidebarSimpleIcon,
  sparkles: SparkleIcon,
  caretDown: CaretDownIcon,
  waveform: WaveformIcon,
  external: ArrowSquareOutIcon,
  stop: StopIcon,
  upload: UploadSimpleIcon,
  close: XIcon,
  expand: CornersOutIcon,
  docs: BookOpenIcon,
  copy: CopyIcon,
  delete: TrashIcon,
  rotate: ArrowsClockwiseIcon,
} as const;

/** Decorative icons only: the enclosing control owns its accessible label. */
export function Icon({ name, size = 20, className }: { name: keyof typeof icons; size?: number; className?: string }) {
  const Glyph = icons[name];
  return <Glyph size={size} weight="regular" className={className ? `icon ${className}` : 'icon'} aria-hidden="true" focusable="false" />;
}
