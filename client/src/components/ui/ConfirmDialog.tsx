import { Button } from './Button';
import { Dialog } from './Dialog';

interface Props {
  title: string;
  body: string;
  confirm: string;
  onConfirm: () => void;
  /** Something else to do instead, offered first. */
  alternative?: { label: string; onChoose: () => void } | undefined;
  onClose: () => void;
}

export function ConfirmDialog({ title, body, confirm, onConfirm, alternative, onClose }: Props) {
  return (
    <Dialog label={title} onClose={onClose}>
      <div className="p-5">
        <h2 className="pr-10 font-display text-xl font-bold">{title}</h2>
        <p className="mt-2 text-soft">{body}</p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          {alternative && (
            <Button
              variant="primary"
              className="col-span-2"
              onClick={() => {
                onClose();
                alternative.onChoose();
              }}
            >
              {alternative.label}
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {confirm}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
