// Read-only lifecycle probe; no prompt capture, network or persistent logs.
export default function(pi: any) {
  for (const name of ['session_start','before_agent_start','agent_end','session_before_compact','session_compact','session_shutdown']) {
    try {
      pi.on(name, (_event: unknown, ctx: any) => {
        process.stderr.write('[gbrain-probe] '+name+'\n');
      });
    } catch { process.stderr.write('[gbrain-probe] unsupported '+name+'\n'); }
  }
}
