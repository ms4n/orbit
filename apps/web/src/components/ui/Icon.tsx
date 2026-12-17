import { forwardRef } from "react";
import { HugeiconsIcon, type HugeiconsProps, type IconSvgElement } from "@hugeicons/react";
import {
  Activity01Icon,
  Add01Icon,
  Alert02Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp02Icon,
  Attachment01Icon,
  Calendar01Icon,
  Calendar03Icon,
  Cancel01Icon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  CircleIcon,
  Clock01Icon,
  ComputerIcon,
  Copy01Icon,
  Delete02Icon,
  Download04Icon,
  Refresh01Icon,
  DragDropVerticalIcon,
  FilterIcon,
  Flag02Icon,
  Folder01Icon,
  GitBranchIcon,
  HelpCircleIcon,
  HighlighterIcon,
  InboxIcon,
  Key01Icon,
  FingerPrintIcon,
  KanbanIcon,
  Layers01Icon,
  LeftToRightListBulletIcon,
  LinkSquare02Icon,
  Loading03Icon,
  Logout01Icon,
  Menu01Icon,
  Mic01Icon,
  Moon02Icon,
  MoreHorizontalIcon,
  Notification01Icon,
  PaintBoardIcon,
  PencilEdit02Icon,
  RepeatIcon,
  RotateLeft01Icon,
  Search01Icon,
  Settings01Icon,
  SidebarLeftIcon,
  StopIcon,
  Sun01Icon,
  Sun03Icon,
  Table01Icon,
  Tag01Icon,
  Tick02Icon,
  Upload04Icon,
  UserAdd01Icon,
  UserGroupIcon,
  WifiOff01Icon,
  AiMagicIcon,
  Bug01Icon,
  Idea01Icon,
  Globe02Icon,
  GlobeOffIcon,
  Link01Icon,
  PinIcon,
  PinOffIcon,
  LockIcon,
  Heading02Icon,
  CodeIcon,
  FlowchartIcon,
  Image01Icon,
  ImageAdd01Icon,
  Comment01Icon,
  HourglassIcon,
} from "@hugeicons/core-free-icons";

/**
 * Hugeicons wrapper. Renders an icon from @hugeicons/core-free-icons with
 * `currentColor`, sized by Tailwind classes (e.g. `w-4 h-4`) as before.
 * `strokeWidth` is in 24px viewBox units.
 */
export type IconProps = Omit<HugeiconsProps, "icon" | "altIcon" | "ref">;

export interface IconComponentProps extends IconProps {
  icon: IconSvgElement;
}

/** Optional global weight tweak (Hugeicons read a touch heavier). */
const STROKE_SCALE = 1;
const DEFAULT_STROKE = 1.5;

export const Icon = forwardRef<SVGSVGElement, IconComponentProps>(function Icon(
  { icon, strokeWidth = DEFAULT_STROKE, ...rest },
  ref,
) {
  return (
    <HugeiconsIcon
      ref={ref}
      icon={icon}
      strokeWidth={Number(strokeWidth) * STROKE_SCALE}
      aria-hidden="true"
      focusable="false"
      {...rest}
    />
  );
});

export type IconComponent = ReturnType<typeof makeIcon>;

function makeIcon(icon: IconSvgElement, name: string) {
  const C = forwardRef<SVGSVGElement, IconProps>((props, ref) => <Icon ref={ref} icon={icon} {...props} />);
  C.displayName = name;
  return C;
}

// Named icons used across the app (names kept short and semantic).
export const Activity = makeIcon(Activity01Icon, "Activity");
export const AlertTriangle = makeIcon(Alert02Icon, "AlertTriangle");
export const ArrowUp = makeIcon(ArrowUp02Icon, "ArrowUp");
export const Bell = makeIcon(Notification01Icon, "Bell");
export const Calendar = makeIcon(Calendar03Icon, "Calendar");
export const CalendarDays = makeIcon(Calendar01Icon, "CalendarDays");
export const Check = makeIcon(Tick02Icon, "Check");
export const CheckCircle2 = makeIcon(CheckmarkCircle02Icon, "CheckCircle2");
export const ChevronDown = makeIcon(ArrowDown01Icon, "ChevronDown");
export const ChevronLeft = makeIcon(ArrowLeft01Icon, "ChevronLeft");
export const ChevronRight = makeIcon(ArrowRight01Icon, "ChevronRight");
export const Circle = makeIcon(CircleIcon, "Circle");
export const Clock = makeIcon(Clock01Icon, "Clock");
export const Columns3 = makeIcon(KanbanIcon, "Columns3");
export const Copy = makeIcon(Copy01Icon, "Copy");
export const Download = makeIcon(Download04Icon, "Download");
export const RefreshCw = makeIcon(Refresh01Icon, "RefreshCw");
export const ExternalLink = makeIcon(LinkSquare02Icon, "ExternalLink");
export const Filter = makeIcon(FilterIcon, "Filter");
export const Flag = makeIcon(Flag02Icon, "Flag");
export const Folder = makeIcon(Folder01Icon, "Folder");
export const GitBranch = makeIcon(GitBranchIcon, "GitBranch");
export const GripVertical = makeIcon(DragDropVerticalIcon, "GripVertical");
export const HelpCircle = makeIcon(HelpCircleIcon, "HelpCircle");
export const Highlighter = makeIcon(HighlighterIcon, "Highlighter");
export const Inbox = makeIcon(InboxIcon, "Inbox");
export const KeyRound = makeIcon(Key01Icon, "KeyRound");
export const Fingerprint = makeIcon(FingerPrintIcon, "Fingerprint");
export const Layers = makeIcon(Layers01Icon, "Layers");
export const List = makeIcon(LeftToRightListBulletIcon, "List");
export const ListChecks = makeIcon(CheckListIcon, "ListChecks");
export const Loader2 = makeIcon(Loading03Icon, "Loader2");
export const LogOut = makeIcon(Logout01Icon, "LogOut");
export const Menu = makeIcon(Menu01Icon, "Menu");
export const Mic = makeIcon(Mic01Icon, "Mic");
export const Monitor = makeIcon(ComputerIcon, "Monitor");
export const Moon = makeIcon(Moon02Icon, "Moon");
export const MoreHorizontal = makeIcon(MoreHorizontalIcon, "MoreHorizontal");
export const Palette = makeIcon(PaintBoardIcon, "Palette");
export const PanelLeft = makeIcon(SidebarLeftIcon, "PanelLeft");
export const Paperclip = makeIcon(Attachment01Icon, "Paperclip");
export const Pencil = makeIcon(PencilEdit02Icon, "Pencil");
export const Plus = makeIcon(Add01Icon, "Plus");
export const Repeat = makeIcon(RepeatIcon, "Repeat");
export const RotateCcw = makeIcon(RotateLeft01Icon, "RotateCcw");
export const Search = makeIcon(Search01Icon, "Search");
export const Settings = makeIcon(Settings01Icon, "Settings");
export const Sparkles = makeIcon(AiMagicIcon, "Sparkles");
export const Square = makeIcon(StopIcon, "Square");
export const Sun = makeIcon(Sun03Icon, "Sun");
export const SunMedium = makeIcon(Sun01Icon, "SunMedium");
export const Table2 = makeIcon(Table01Icon, "Table2");
export const Tag = makeIcon(Tag01Icon, "Tag");
export const Trash2 = makeIcon(Delete02Icon, "Trash2");
export const Upload = makeIcon(Upload04Icon, "Upload");
export const UserPlus = makeIcon(UserAdd01Icon, "UserPlus");
export const Users = makeIcon(UserGroupIcon, "Users");
export const WifiOff = makeIcon(WifiOff01Icon, "WifiOff");
export const X = makeIcon(Cancel01Icon, "X");
export const Bug = makeIcon(Bug01Icon, "Bug");
export const Lightbulb = makeIcon(Idea01Icon, "Lightbulb");
export const Globe = makeIcon(Globe02Icon, "Globe");
export const GlobeOff = makeIcon(GlobeOffIcon, "GlobeOff");
export const Link = makeIcon(Link01Icon, "Link");
export const Pin = makeIcon(PinIcon, "Pin");
export const PinOff = makeIcon(PinOffIcon, "PinOff");
export const Lock = makeIcon(LockIcon, "Lock");
export const Heading = makeIcon(Heading02Icon, "Heading");
export const Code = makeIcon(CodeIcon, "Code");
export const Flowchart = makeIcon(FlowchartIcon, "Flowchart");
export const ImageIcon = makeIcon(Image01Icon, "ImageIcon");
export const ImagePlus = makeIcon(ImageAdd01Icon, "ImagePlus");
export const MessageCircle = makeIcon(Comment01Icon, "MessageCircle");
export const Hourglass = makeIcon(HourglassIcon, "Hourglass");
