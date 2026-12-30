// The icons of the app, by name, so that each one only adds its own path to the bundle.
// A template writes <font-awesome-icon icon="name" />; a new one goes here first.
import { library } from "@fortawesome/fontawesome-svg-core";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { faStar as faStarOutline } from "@fortawesome/free-regular-svg-icons";
import {
    faArrowLeft,
    faArrowRightArrowLeft,
    faArrowRightFromBracket,
    faArrowRightToBracket,
    faArrowUpFromBracket,
    faBackward,
    faBackwardFast,
    faBackwardStep,
    faCheck,
    faChevronDown,
    faChevronLeft,
    faChevronRight,
    faChevronUp,
    faCircleQuestion,
    faClock,
    faClockRotateLeft,
    faClone,
    faComment,
    faDrum,
    faEllipsis,
    faEllipsisVertical,
    faFile,
    faFileArrowUp,
    faFolder,
    faForward,
    faForwardFast,
    faGaugeSimple,
    faGear,
    faGrip,
    faGuitar,
    faHand,
    faHandPointUp,
    faHeadphones,
    faList,
    faLocationCrosshairs,
    faMagnifyingGlass,
    faMicrophone,
    faMusic,
    faPause,
    faPen,
    faPlay,
    faPlus,
    faRepeat,
    faRotate,
    faRotateLeft,
    faRotateRight,
    faRulerHorizontal,
    faSliders,
    faStar,
    faStopwatch,
    faTableCells,
    faTrash,
    faTrashCan,
    faUser,
    faVolumeXmark,
    faWandMagicSparkles,
    faWaveSquare,
    faXmark,
} from "@fortawesome/free-solid-svg-icons";

const transport = [faPlay, faPause, faBackward, faBackwardFast, faBackwardStep, faForward, faForwardFast, faRepeat, faStopwatch, faGaugeSimple, faVolumeXmark, faHeadphones];
const editing = [faPen, faTrash, faTrashCan, faClone, faRotate, faRotateLeft, faRotateRight, faClockRotateLeft, faWandMagicSparkles, faRulerHorizontal, faTableCells, faGrip, faHand, faHandPointUp];
const navigation = [faArrowLeft, faArrowRightArrowLeft, faArrowRightFromBracket, faArrowRightToBracket, faArrowUpFromBracket, faChevronDown, faChevronLeft, faChevronRight, faChevronUp];
const things = [faFile, faFileArrowUp, faFolder, faList, faMusic, faGuitar, faDrum, faMicrophone, faWaveSquare, faComment, faUser, faClock, faSliders, faGear];
const marks = [faCheck, faXmark, faPlus, faStar, faStarOutline, faMagnifyingGlass, faLocationCrosshairs, faCircleQuestion, faEllipsis, faEllipsisVertical];

library.add(...transport, ...editing, ...navigation, ...things, ...marks);

export { FontAwesomeIcon };
