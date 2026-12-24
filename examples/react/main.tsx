import { createMongoAbility } from '@casl/ability';
import { Permit } from 'permit-fe-sdk';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

function Editor({ user }: { user: string }) {
  const [status, setStatus] = useState('Loading');
  useEffect(() => {
    const client = Permit({ loggedInUser: user, backendUrl: 'http://127.0.0.1:4000/' });
    let active = true;
    async function load() {
      try {
        await client.loadLocalStateBulk([{ action: 'edit', resource: 'document' }]);
        if (!active) return;
        const ability = createMongoAbility(client.getCaslJson());
        setStatus(ability.can('edit', 'document') ? 'Allowed' : 'Denied');
      } catch {
        if (active) setStatus('Permissions unavailable');
      }
    }
    void load();
    return () => {
      active = false;
      client.reset();
    };
  }, [user]);
  if (status === 'Allowed') {
    return (
      <label>
        Edit document <textarea />
      </label>
    );
  }
  return <p role="status">{status}</p>;
}

function App() {
  const [user, setUser] = useState('');
  return (
    <>
      <h1>Document permissions</h1>
      <label>
        User
        <select value={user} onChange={(event) => setUser(event.target.value)}>
          <option value="">Signed out</option>
          <option value="alice">Alice</option>
          <option value="bob">Bob</option>
        </select>
      </label>
      {user && <Editor key={user} user={user} />}
    </>
  );
}

const container = document.querySelector('main');
if (!container) throw new Error('Missing the main application element');
createRoot(container).render(<App />);
