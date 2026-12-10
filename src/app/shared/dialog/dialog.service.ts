import { Injectable, signal } from '@angular/core';

export interface DialogOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export interface DialogRequest extends DialogOptions {
  resolve: (value: boolean) => void;
}

@Injectable({ providedIn: 'root' })
export class DialogService {
  private readonly current = signal<DialogRequest | null>(null);
  readonly open = this.current.asReadonly();

  confirm(options: DialogOptions): Promise<boolean> {
    this.close(false);
    return new Promise<boolean>((resolve) => this.current.set({ ...options, resolve }));
  }

  close(value: boolean): void {
    const request = this.current();
    if (!request) return;
    this.current.set(null);
    request.resolve(value);
  }
}
