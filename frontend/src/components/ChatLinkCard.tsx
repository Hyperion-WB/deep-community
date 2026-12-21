import { Link2 } from 'lucide-react';
import { promptExternalLink } from './ExternalLinkModal';
import { Postcard } from './Postcard';
import { GitHubIcon } from './GitHubIcon';
import { parseGitHubRepo } from './GitHubRepoCard';

export function ChatLinkCard({ url }: { url: URL }) {
  const isGitHub = ['github.com', 'www.github.com', 'gist.github.com'].includes(url.hostname);
  const repository = isGitHub && url.hostname !== 'gist.github.com' ? parseGitHubRepo(url.href) : null;
  const title = repository ? `${repository.owner}/${repository.repo}` : isGitHub ? 'GitHub' : url.host;
  const destination = url.host + (url.pathname === '/' ? '' : url.pathname) + url.search + url.hash;

  return (
    <Postcard
      scene="link"
      label={isGitHub ? 'GitHub' : '网页链接'}
      title={title}
      art={isGitHub ? <GitHubIcon className="h-7 w-7" /> : <Link2 size={26} />}
      meta={destination}
      action="打开链接"
      tooltip={url.href}
      onOpen={() => promptExternalLink(url.href, true)}
    />
  );
}
