import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";

export default function AuthPage({ needsSetup }: { needsSetup: boolean }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(needsSetup ? "/api/auth/setup" : "/api/auth/login", { body: { email, password } });
      await qc.invalidateQueries({ queryKey: ["auth"] });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4">
        <div>
          <h1 className="text-xl font-semibold">Invest Intelligence</h1>
          <p className="mt-1 text-sm text-muted">
            {needsSetup ? "Crée ton compte local. Il reste sur ton ordinateur." : "Connecte-toi à ton espace."}
          </p>
        </div>
        <div>
          <label className="label" htmlFor="email">E-mail</label>
          <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label className="label" htmlFor="pw">Mot de passe {needsSetup && "(12 caractères minimum)"}</label>
          <input id="pw" className="input" type="password" autoComplete={needsSetup ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={needsSetup ? 12 : 1} />
        </div>
        {error && <p className="text-sm text-down">{error}</p>}
        <button className="btn w-full justify-center" disabled={busy}>{needsSetup ? "Créer mon compte" : "Se connecter"}</button>
        <p className="text-xs text-muted">Ce mot de passe protège l'application. Ne saisis jamais ici le mot de passe de tes comptes Trading 212 ou Bitpanda.</p>
      </form>
    </div>
  );
}
