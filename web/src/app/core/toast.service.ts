import { Injectable, signal } from '@angular/core';

export interface Toast { id: number; kind: 'ok' | 'high' | 'medium' | 'info'; title: string; body?: string; }

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<Toast[]>([]);
  private seq = 0;

  show(kind: Toast['kind'], title: string, body?: string, ms = 5200) {
    const t = { id: ++this.seq, kind, title, body };
    this.toasts.update((l) => [...l, t]);
    setTimeout(() => this.dismiss(t.id), ms);
  }
  dismiss(id: number) {
    this.toasts.update((l) => l.filter((t) => t.id !== id));
  }
}
