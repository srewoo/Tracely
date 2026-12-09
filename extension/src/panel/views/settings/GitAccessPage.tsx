import { GitHostCard } from '../../components/GitHostCard';
import { JiraCard } from '../../components/JiraCard';
import { Section } from '../../components/Section';

export function GitAccessPage() {
  return (
    <>
      <Section title="Access tokens" hint="Needed only for private repositories. Tracely uses the token that matches a repository's host automatically.">
        <div class="stack" style={{ gap: '10px' }}>
          <GitHostCard kind="github" />
          <GitHostCard kind="gitlab" />
          <GitHostCard kind="bitbucket" />
        </div>
      </Section>
      <Section title="Issue tracker" hint="Optional. Lets you create a Jira issue from a finding. GitHub and GitLab issues open prefilled on the host and need no token here.">
        <JiraCard />
      </Section>
    </>
  );
}
