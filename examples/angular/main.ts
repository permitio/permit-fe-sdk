import { Component, type OnDestroy, signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { createMongoAbility } from '@casl/ability';
import { Permit, type PermitCheckSchema } from 'permit-fe-sdk';

// oxlint-disable-next-line new-cap -- Angular uses Component as a class decorator.
@Component({
  selector: 'main',
  template: `
    <h1>Document permissions</h1>
    <label
      >User
      <select #user (change)="selectUser(user.value)">
        <option value="">Signed out</option>
        <option value="alice">Alice</option>
        <option value="bob">Bob</option>
      </select>
    </label>
    @if (status() === 'Allowed') {
      <label>Edit document <textarea></textarea></label>
    } @else {
      <p role="status">{{ status() }}</p>
    }
  `,
})
class App implements OnDestroy {
  readonly status = signal('');
  private client: PermitCheckSchema | undefined;

  async selectUser(user: string) {
    this.clear();
    if (!user) return;
    this.status.set('Loading');
    const client = Permit({ loggedInUser: user, backendUrl: 'http://127.0.0.1:4000/' });
    this.client = client;
    try {
      await client.loadLocalStateBulk([{ action: 'edit', resource: 'document' }]);
      if (this.client !== client) return;
      const ability = createMongoAbility(client.getCaslJson());
      this.status.set(ability.can('edit', 'document') ? 'Allowed' : 'Denied');
    } catch {
      if (this.client === client) this.status.set('Permissions unavailable');
    }
  }

  private clear() {
    this.client?.reset();
    this.client = undefined;
    this.status.set('');
  }

  ngOnDestroy() {
    this.clear();
  }
}

await bootstrapApplication(App);
