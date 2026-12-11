// The invite popover: groups on the wall. Create one (a shared grid is
// made and an invite code with it), join one by code, and see the
// code's QR so a second phone can scan it. The wall supplies the
// actions; this popover supplies the fields, the QR and the note.
import { inviteQr } from './invite-qr';

/** What the invite popover needs the wall to do. */
export interface InviteActions {
  createGroup(name: string): Promise<{ name: string; code: string; gridId: string } | { error: string }>;
  acceptInvite(code: string): Promise<{ name: string; gridId: string } | { error: string }>;
  flyTo(gridId: string): void;
}

/** The fields' shared shape: a labelled input and its id. */
function inviteField(id: string, placeholder: string, maxlength: number): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.id = id;
  input.placeholder = placeholder;
  input.maxLength = maxlength;
  input.autocomplete = 'off';
  input.spellcheck = false;
  return input;
}

export class InvitePop {
  readonly button: HTMLButtonElement;
  readonly pop: HTMLElement;
  private nameInput: HTMLInputElement;
  private codeInput: HTMLInputElement;
  private note: HTMLElement;
  private made: HTMLElement;

  constructor(private actions: InviteActions) {
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'dock__item';
    this.button.textContent = 'groups';
    this.button.title = 'make a shared wall, or join one by its invite code';
    this.button.id = 'dock-groups';

    this.pop = document.createElement('div');
    this.pop.className = 'dock-pop';
    const body = document.createElement('div');
    body.className = 'dock-pop__body invite';

    const nameLabel = document.createElement('label');
    nameLabel.className = 'dock-pop__field';
    nameLabel.append('name: ', inviteField('invite-name', 'dorm 412', 40));
    this.nameInput = nameLabel.querySelector('input')!;

    const make = document.createElement('button');
    make.type = 'button';
    make.className = 'hud-primary';
    make.textContent = 'make a shared wall';
    make.id = 'invite-create';

    const codeLabel = document.createElement('label');
    codeLabel.className = 'dock-pop__field';
    codeLabel.append('invite code: ', inviteField('invite-code', 'a1b2c3d4', 20));
    this.codeInput = codeLabel.querySelector('input')!;

    const join = document.createElement('button');
    join.type = 'button';
    join.className = 'hud-primary';
    join.textContent = 'join with the code';
    join.id = 'invite-join';

    this.note = document.createElement('p');
    this.note.className = 'account__note';
    this.note.id = 'invite-note';

    // The created/joined group, with its QR for a second phone.
    this.made = document.createElement('div');
    this.made.className = 'invite__made';
    this.made.id = 'invite-made';
    this.made.hidden = true;

    body.append(nameLabel, make, codeLabel, join, this.note, this.made);
    this.pop.append(body);

    make.addEventListener('click', () => void this.create());
    join.addEventListener('click', () => void this.join());
    // Enter in the code joins; the composing check keeps a CJK IME's
    // confirming Enter from joining mid-composition (229 covers Safari).
    for (const [input, run] of [[this.codeInput, () => this.join()] as const]) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (e.isComposing || e.keyCode === 229) return;
          run();
        }
      });
    }
  }

  /** A visitor opens the popover; the account session state may change. */
  onOpen(): void {
    this.note.textContent = '';
    this.made.hidden = true;
  }

  private async create(): Promise<void> {
    const name = this.nameInput.value.trim();
    if (!name) {
      this.note.textContent = 'give the group a name first';
      return;
    }
    this.note.textContent = 'making the shared wall…';
    const res = await this.actions.createGroup(name);
    if ('error' in res) {
      this.note.textContent = res.error;
      return;
    }
    this.note.textContent = `“${res.name}” is on the wall — show the code to invite`;
    await this.showInvite(res.name, res.code, res.gridId);
  }

  private async join(): Promise<void> {
    const code = this.codeInput.value.trim();
    if (!code) {
      this.note.textContent = 'paste the invite code first';
      return;
    }
    this.note.textContent = 'joining…';
    const res = await this.actions.acceptInvite(code);
    if ('error' in res) {
      this.note.textContent = res.error;
      return;
    }
    this.note.textContent = `you are in “${res.name}”`;
    await this.showInvite(res.name, code, res.gridId);
  }

  /** The group card: name, the code as text, its QR, a way to fly there. */
  private async showInvite(name: string, code: string, gridId: string): Promise<void> {
    this.made.textContent = '';
    const title = document.createElement('div');
    title.className = 'invite__title';
    title.textContent = name;
    const codeRow = document.createElement('div');
    codeRow.className = 'invite__code';
    codeRow.textContent = code;
    codeRow.id = 'invite-code-shown';
    const qr = document.createElement('img');
    qr.className = 'invite__qr';
    qr.alt = `invite QR for ${name}`;
    try {
      qr.src = await inviteQr(code);
    } catch {
      // No QR: the text code above still carries the invite.
      qr.remove();
    }
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'hud-primary invite__go';
    go.textContent = 'fly to the group wall';
    go.addEventListener('click', () => this.actions.flyTo(gridId));
    this.made.append(title, codeRow, go, qr);
    this.made.hidden = false;
  }
}
