export default function Footer({ note = 'SIGNED REASONS · ONCHAIN ALLOWANCES' }: { note?: string }) {
  return <footer className="site-footer">
    <span className="footer-brand">COOKIEJAR</span>
    <span className="footer-note">{note}</span>
    <a className="raidguild-credit" href="https://raidguild.org" target="_blank" rel="noreferrer">
      <img src="/raidguild-crossed-swords.svg" width="32" height="30" alt="" />
      <span>Built by RaidGuild</span>
    </a>
  </footer>;
}
