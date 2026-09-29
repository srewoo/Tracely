import { connectOpen } from '../state';
import { RepoConnect } from './RepoConnect';
import { Sheet } from './Sheet';

const close = (): void => { connectOpen.value = false; };

export function ConnectSheet() {
  return (
    <Sheet title="Connect a repository" onClose={close}>
      <RepoConnect onDone={close} />
    </Sheet>
  );
}
