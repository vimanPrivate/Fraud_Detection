import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '../../core/auth.service';
import { errorMessage } from '../../data/api-error';
import { LookupStore } from '../../core/lookup.store';
import { GaugeComponent } from '../../shared/gauge.component';

@Component({
  selector: 'app-login',
  imports: [FormsModule, LucideAngularModule, GaugeComponent],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private lookups = inject(LookupStore);

  username = '';
  password = '';
  showPw = signal(false);
  busy = signal(false);
  error = signal('');

  demo = [
    { u: 'admin', p: 'Admin@123', who: 'Finance controller', sees: 'Everything, rule settings' },
    { u: 'manager', p: 'Manager@123', who: 'Branch manager', sees: 'Colombo approvals' },
    { u: 'manager.galle', p: 'Manager@123', who: 'Galle branch manager', sees: 'Galle approvals' },
    { u: 'buyer', p: 'Buyer@123', who: 'Procurement officer', sees: 'Records purchases' },
    { u: 'store', p: 'Store@123', who: 'Warehouse keeper', sees: 'Records stock counts' },
    { u: 'accounts', p: 'Accounts@123', who: 'Accounts payable', sees: 'Supplier invoices, payments' },
    { u: 'cash.galle', p: 'Cash@123', who: 'Cashier, Galle', sees: 'Closes the day' },
    { u: 'sales.c', p: 'Sales@123', who: 'Employee C, sales', sees: 'Raises invoices' },
    { u: 'sales.d', p: 'Sales@123', who: 'Employee D, sales', sees: 'Invoices and refunds' },
  ];

  fill(d: { u: string; p: string }) {
    this.username = d.u;
    this.password = d.p;
    this.error.set('');
  }

  async submit() {
    if (!this.username || !this.password) {
      this.error.set('Enter your username and password.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      const user = await this.auth.login(this.username, this.password);
      this.lookups.reset();
      const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl') || this.auth.homeFor(user.role);
      this.router.navigateByUrl(returnUrl);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
