import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupStore } from '../../core/lookup.store';
import { ToastService } from '../../core/toast.service';
import { CountsStore } from '../../core/counts.store';
import { errorMessage } from '../../data/api-error';
import { BankLine, BankLineStatus, BankStatement } from '../../core/models';
import { DateFormat, Field, Grid, Mapping, detectLayout, guessDateFormat, readStatementFile, toLines } from '../../data/bank-file';
import { UI } from '../../shared/ui';

const STATUS: Record<BankLineStatus, { text: string; cls: string; group: string }> = {
  MATCHED: { text: 'Matched', cls: 'ok', group: '' },
  BANK_CHARGE: { text: 'Bank charge', cls: 'neutral', group: '' },
  UNRECORDED_DEBIT: { text: 'No payment record', cls: 'high', group: 'Money out with no record in the system' },
  HELD_PAID: { text: 'Held but paid', cls: 'high', group: 'Held or rejected payments that left the bank' },
  PAID_TWICE: { text: 'Paid twice', cls: 'high', group: 'Suppliers paid twice' },
  WRONG_ACCOUNT: { text: 'Wrong account', cls: 'high', group: 'Paid to an account that is not the supplier\'s' },
  UNRECORDED_CREDIT: { text: 'No record', cls: 'low', group: 'Money in with no matching record' },
};

@Component({
  selector: 'app-bank',
  imports: [FormsModule, RouterLink, ...UI],
  templateUrl: './bank.component.html',
  styleUrl: './bank.component.scss',
})
export class BankComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private counts = inject(CountsStore);
  auth = inject(AuthService);
  lk = inject(LookupStore);

  statements = signal<BankStatement[]>([]);
  selectedId = signal<string>('');
  filter = signal<'exceptions' | 'all'>('exceptions');
  confirmDelete = signal(false);
  canUpload = this.auth.hasRole('admin');
  rules = computed(() => this.lk.settings()!.bank);

  current = computed(() => this.statements().find((s) => s.id === this.selectedId()) ?? this.statements()[0] ?? null);
  lines = computed(() => {
    const st = this.current();
    if (!st) return [];
    return this.filter() === 'all' ? st.lines : st.lines.filter((l) => !['MATCHED', 'BANK_CHARGE'].includes(l.status));
  });
  groups = computed(() => {
    const st = this.current();
    if (!st) return [];
    const order: BankLineStatus[] = ['UNRECORDED_DEBIT', 'HELD_PAID', 'PAID_TWICE', 'WRONG_ACCOUNT', 'UNRECORDED_CREDIT'];
    const g = order
      .map((k) => ({ key: k as string, title: STATUS[k].group, cls: STATUS[k].cls, items: st.lines.filter((l) => l.status === k).map((l) => ({ date: l.date, text: l.description, amount: l.debit || l.credit, note: l.note })) }))
      .filter((x) => x.items.length);
    if (st.missingDeposits.length)
      g.splice(1, 0, { key: 'MISSING_DEPOSIT', title: 'Cash deposits recorded but not in the bank', cls: 'high',
        items: st.missingDeposits.map((m) => ({ date: m.date, text: m.label, amount: m.amount, note: `Cash-up ${m.id}` })) });
    if (st.missingPayments.length)
      g.push({ key: 'MISSING_PAYMENT', title: 'Payments marked paid but not on the statement', cls: 'medium',
        items: st.missingPayments.map((m) => ({ date: m.date, text: m.label, amount: m.amount, note: `Payment ${m.id}` })) });
    return g;
  });
  matchedPct = computed(() => {
    const st = this.current();
    return st && st.lines.length ? Math.round((st.totals.matched / st.lines.length) * 100) : 0;
  });

  /* ---------------- upload wizard ---------------- */
  drawer = signal(false);
  fileName = signal('');
  grid = signal<Grid>([]);
  headerRow = signal(0);
  mapping = signal<Mapping>({});
  amountMode = signal<'split' | 'signed'>('split');
  dateFormat = signal<DateFormat>('DMY');
  account = '';
  reading = signal(false);
  saving = signal(false);
  uploadError = signal('');
  dragging = signal(false);

  fields: { key: Field; label: string; optional?: boolean }[] = [
    { key: 'date', label: 'Date' },
    { key: 'description', label: 'Description' },
    { key: 'reference', label: 'Reference', optional: true },
    { key: 'debit', label: 'Money out (debit)' },
    { key: 'credit', label: 'Money in (credit)' },
    { key: 'amount', label: 'Amount (minus = money out)' },
    { key: 'balance', label: 'Balance', optional: true },
  ];
  visibleFields = computed(() =>
    this.fields.filter((f) => (this.amountMode() === 'signed' ? !['debit', 'credit'].includes(f.key) : f.key !== 'amount'))
  );
  headers = computed(() => (this.grid()[this.headerRow()] ?? []).map((h, i) => h || `Column ${i + 1}`));
  parsed = computed(() => {
    const m = { ...this.mapping() };
    if (this.amountMode() === 'signed') { delete m.debit; delete m.credit; } else delete m.amount;
    if (m.date === undefined || (this.amountMode() === 'signed' ? m.amount === undefined : m.debit === undefined && m.credit === undefined))
      return { lines: [], errors: [], ready: false };
    return { ...toLines(this.grid(), this.headerRow(), m, this.dateFormat()), ready: true };
  });
  parsedTotals = computed(() => {
    const l = this.parsed().lines;
    return {
      out: l.reduce((a, x) => a + x.debit, 0), in: l.reduce((a, x) => a + x.credit, 0),
      from: l.reduce((a, x) => (a && a < x.date ? a : x.date), ''), to: l.reduce((a, x) => (a > x.date ? a : x.date), ''),
    };
  });

  constructor() {
    this.load();
  }

  load(selectId?: string) {
    this.api.bankStatements().subscribe((s) => {
      this.statements.set(s);
      if (selectId) this.selectedId.set(selectId);
    });
  }

  status(s: BankLineStatus) { return STATUS[s]; }
  matchPath(l: BankLine) { return l.match?.type === 'cashUp' ? '/cash' : '/supplier-payments'; }

  downloadSample() {
    this.api.sampleStatement().subscribe((csv) => {
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'sample-bank-statement-dec-2026.csv';
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  openUpload() {
    this.reset();
    this.drawer.set(true);
  }

  private reset() {
    this.fileName.set('');
    this.grid.set([]);
    this.mapping.set({});
    this.uploadError.set('');
    this.account = '';
  }

  onDrop(ev: DragEvent) {
    ev.preventDefault();
    this.dragging.set(false);
    const f = ev.dataTransfer?.files?.[0];
    if (f) this.read(f);
  }

  onPick(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) this.read(f);
  }

  async read(file: File) {
    this.uploadError.set('');
    this.reading.set(true);
    try {
      const grid = await readStatementFile(file);
      if (grid.length < 2) throw new Error('The file has no rows. Check it is the statement export.');
      const { headerRow, mapping } = detectLayout(grid);
      this.grid.set(grid);
      this.fileName.set(file.name);
      this.headerRow.set(headerRow);
      this.mapping.set(mapping);
      this.amountMode.set(mapping.amount !== undefined && mapping.debit === undefined ? 'signed' : 'split');
      const dates = grid.slice(headerRow + 1, headerRow + 40).map((r) => (mapping.date !== undefined ? r[mapping.date] ?? '' : ''));
      this.dateFormat.set(guessDateFormat(dates));
      // An account line above the header, e.g. "Current Account 1002 7788 9900".
      const acct = grid.slice(0, headerRow).map((r) => r.join(' ')).find((t) => /account/i.test(t));
      this.account = acct ? acct.replace(/^.*?(current|savings)?\s*account\s*/i, '').trim().slice(0, 60) : '';
    } catch (e) {
      this.uploadError.set((e as Error).message);
    } finally {
      this.reading.set(false);
    }
  }

  setMap(field: Field, value: string) {
    this.mapping.update((m) => {
      const next = { ...m };
      if (value === '') delete next[field];
      else next[field] = Number(value);
      return next;
    });
  }

  setHeaderRow(v: string) {
    const r = Number(v);
    this.headerRow.set(r);
    this.mapping.set(detectLayout(this.grid().slice(r)).mapping);
  }

  importStatement() {
    const p = this.parsed();
    if (!p.lines.length) return this.uploadError.set('No transactions could be read. Check the column choices and date format.');
    this.saving.set(true);
    this.api.importBankStatement({ fileName: this.fileName(), account: this.account, lines: p.lines }).subscribe({
      next: ({ record }) => {
        this.saving.set(false);
        this.drawer.set(false);
        this.filter.set('exceptions');
        const ex = record.totals.exceptions;
        this.toast.show(ex ? 'high' : 'ok', `Statement reconciled: ${record.totals.matched} of ${record.lines.length} lines matched`,
          ex ? `${ex} exception${ex > 1 ? 's' : ''} raised as alerts.` : 'Everything agrees with the records.', 7000);
        this.load(record.id);
        this.counts.refresh();
      },
      error: (e) => { this.saving.set(false); this.uploadError.set(errorMessage(e)); },
    });
  }

  deleteStatement(st: BankStatement) {
    this.api.deleteBankStatement(st.id).subscribe({
      next: () => {
        this.confirmDelete.set(false);
        this.selectedId.set('');
        this.toast.show('ok', 'Statement deleted', 'Its open alerts were dismissed. You can upload it again.');
        this.load();
        this.counts.refresh();
      },
      error: (e) => this.toast.show('high', 'Not deleted', errorMessage(e)),
    });
  }
}
