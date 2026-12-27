/** iPhone: how to put the game on the home screen, where it opens full screen. */
import { useId } from "react";
import { Dialog } from "../components/Dialog";
import { SheetHeader } from "../components/SheetHeader";
import styles from "./shell.module.css";

export default function HomeScreenHowTo({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  return (
    <Dialog open onClose={onClose} titleId={titleId}>
      <SheetHeader titleId={titleId} title="Play full screen" description="On iPhone, add Lofi Chronicles to your home screen. It opens full screen, with no browser bars." onClose={onClose} />
      <ol className={styles.fullscreenSteps}>
        <li>
          Tap <strong>Share</strong> (the square with an arrow, in the address bar or the bottom bar).
        </li>
        <li>
          Choose <strong>Add to Home Screen</strong>.
        </li>
        <li>
          Open <strong>Lofi Chronicles</strong> from your home screen.
        </li>
      </ol>
    </Dialog>
  );
}
