import { Component, Pipe, PipeTransform, computed, input } from '@angular/core';
import { LucideAngularModule } from 'lucide-angular';
import { AlertStatus, InvoiceStatus, Risk } from '../core/models';

/** Rs. 1,234,567 - or compact (Rs. 1.2M) */
@Pipe({ name: 'lkr' })
export class LkrPipe implements PipeTransform {
  transform(v: number | null | undefined, compact = false): string {
    const n = Number(v || 0);
    if (compact && Math.abs(n) >= 1000) {
      const f = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
      return `Rs. ${f}`;
    }
    return `Rs. ${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  }
}

@Pipe({ name: 'when' })
export class WhenPipe implements PipeTransform {
  transform(v: string | null | undefined, withTime = false): string {
    if (!v) return '';
    const d = new Date(v.length === 10 ? v + 'T00:00:00' : v);
    return d.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    });
  }
}

const RISK_TEXT: Record<Risk, string> = { high: 'High risk', medium: 'Review', low: 'Low', ok: 'Clear' };
const RISK_ICON: Record<Risk, string> = { high: 'shield-alert', medium: 'triangle-alert', low: 'info', ok: 'circle-check' };

@Component({
  selector: 'risk-chip',
  imports: [LucideAngularModule],
  template: `<span class="chip" [class]="'chip ' + risk()"><lucide-icon [name]="icon()" [size]="13" [strokeWidth]="2.4" />{{ text() }}</span>`,
})
export class RiskChipComponent {
  risk = input.required<Risk>();
  label = input<string>();
  icon = computed(() => RISK_ICON[this.risk()]);
  text = computed(() => this.label() ?? RISK_TEXT[this.risk()]);
}

const STATUS: Record<AlertStatus | InvoiceStatus, { cls: string; text: string; icon: string }> = {
  OPEN: { cls: 'high', text: 'Open', icon: 'siren' },
  INVESTIGATING: { cls: 'medium', text: 'Investigating', icon: 'search' },
  RESOLVED: { cls: 'ok', text: 'Resolved', icon: 'check' },
  DISMISSED: { cls: 'neutral', text: 'Dismissed', icon: 'ban' },
  COMPLETED: { cls: 'ok', text: 'Completed', icon: 'check' },
  PENDING_APPROVAL: { cls: 'medium', text: 'Held for approval', icon: 'lock' },
  APPROVED: { cls: 'accent', text: 'Manager approved', icon: 'shield-check' },
  REJECTED: { cls: 'high', text: 'Discount rejected', icon: 'x' },
};

@Component({
  selector: 'status-chip',
  imports: [LucideAngularModule],
  template: `<span class="chip" [class]="'chip ' + s().cls"><lucide-icon [name]="s().icon" [size]="13" [strokeWidth]="2.4" />{{ s().text }}</span>`,
})
export class StatusChipComponent {
  status = input.required<AlertStatus | InvoiceStatus>();
  s = computed(() => STATUS[this.status()]);
}

export const UI = [LkrPipe, WhenPipe, RiskChipComponent, StatusChipComponent, LucideAngularModule];
