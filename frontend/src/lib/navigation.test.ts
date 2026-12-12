import { describe, it, expect } from 'vitest';
import { getSessionListPath, isAssistantPath, getPathWithReturnTo, getReturnToPath, getRepoPath, getServerProjectPath, getServerSessionPath, getSessionPath, parseActivePickerSession, parseRepoRoute, parseServerProjectRoute, parseServerSessionRoute } from './navigation';
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas';

describe('isAssistantPath', () => {
  it('returns true for /assistant', () => {
    expect(isAssistantPath('/assistant')).toBe(true);
  });

  it('returns true for legacy /repos/0/assistant', () => {
    expect(isAssistantPath('/repos/0/assistant')).toBe(true);
  });

  it('returns true for legacy /repos/5/assistant', () => {
    expect(isAssistantPath('/repos/5/assistant')).toBe(true);
  });

  it('returns false for /repos/5', () => {
    expect(isAssistantPath('/repos/5')).toBe(false);
  });

  it('returns false for /schedules', () => {
    expect(isAssistantPath('/schedules')).toBe(false);
  });
});

describe('getSessionListPath', () => {
  it('returns repo path for non-assistant sessions', () => {
    expect(getSessionListPath(42, false)).toBe('/repos/42');
    expect(getSessionListPath('123', false)).toBe('/repos/123');
  });

  it('returns assistant session list path for assistant sessions', () => {
    expect(getSessionListPath(42, true)).toBe('/assistant');
    expect(getSessionListPath('123', true)).toBe('/assistant');
  });

  it('includes tab param when tab is workspaces', () => {
    expect(getSessionListPath(42, false, 'workspaces')).toBe('/repos/42?repoTab=workspaces');
  });

  it('omits tab param for repo/default tab', () => {
    expect(getSessionListPath(42, false, 'repo')).toBe('/repos/42');
    expect(getSessionListPath(42, false, undefined)).toBe('/repos/42');
  });

  it('ignores tab param for assistant sessions', () => {
    expect(getSessionListPath(42, true, 'workspaces')).toBe('/assistant');
  });
});

describe('getSessionPath', () => {
  it('builds a session detail path from a numeric or string repo id', () => {
    expect(getSessionPath(5, 'ses_1')).toBe('/repos/5/sessions/ses_1');
    expect(getSessionPath('5', 'ses_1')).toBe('/repos/5/sessions/ses_1');
  });

  it('marks assistant repo sessions with the assistant param', () => {
    expect(getSessionPath(0, 'ses_1')).toBe('/repos/0/sessions/ses_1?assistant=1');
    expect(getSessionPath('0', 'ses_1')).toBe('/repos/0/sessions/ses_1?assistant=1');
  });

  it('includes a repoTab query param when provided', () => {
    expect(getSessionPath(5, 'ses_1', { repoTab: 'workspaces' })).toBe('/repos/5/sessions/ses_1?repoTab=workspaces');
  });

  it('combines the assistant and repoTab query params', () => {
    expect(getSessionPath(0, 'ses_1', { repoTab: 'workspaces' })).toBe(
      '/repos/0/sessions/ses_1?assistant=1&repoTab=workspaces'
    );
  });

  it('builds a linked server session path for a remote server id', () => {
    expect(getSessionPath(0, 'ses_1', { serverId: 'srv_kitchen' })).toBe(
      '/servers/srv_kitchen/sessions/ses_1'
    );
    expect(getSessionPath(5, 'ses_1', { repoTab: 'workspaces', serverId: 'srv_kitchen' })).toBe(
      '/servers/srv_kitchen/sessions/ses_1'
    );
  });

  it('keeps local repo paths when the server id is local', () => {
    expect(getSessionPath(5, 'ses_1', { serverId: 'local' })).toBe('/repos/5/sessions/ses_1');
  });
});

describe('linked server paths', () => {
  it('builds server and server session paths with encoded segments', () => {
    expect(getServerSessionPath('srv_kitchen', 'ses_1')).toBe('/servers/srv_kitchen/sessions/ses_1');
    expect(getServerSessionPath('srv a/b', 'ses 1')).toBe('/servers/srv%20a%2Fb/sessions/ses%201');
  });
});

describe('getRepoPath', () => {
  it('routes the assistant repo to the assistant page and others to their repo page', () => {
    expect(getRepoPath(0)).toBe('/assistant');
    expect(getRepoPath(5)).toBe('/repos/5');
  });
});

describe('parseRepoRoute', () => {
  it('parses a repo and session route', () => {
    expect(parseRepoRoute('/repos/5/sessions/ses_1')).toEqual({
      repoId: 5,
      section: 'sessions',
      sessionId: 'ses_1',
    });
  });

  it('parses a repo route without a section', () => {
    expect(parseRepoRoute('/repos/5')).toEqual({ repoId: 5, section: null, sessionId: null });
  });

  it('parses a repo section route without a session id', () => {
    expect(parseRepoRoute('/repos/5/schedules')).toEqual({
      repoId: 5,
      section: 'schedules',
      sessionId: null,
    });
    expect(parseRepoRoute('/repos/5/sessions')).toEqual({
      repoId: 5,
      section: 'sessions',
      sessionId: null,
    });
  });

  it('returns nulls for an unrelated route', () => {
    expect(parseRepoRoute('/')).toEqual({ repoId: null, section: null, sessionId: null });
  });
});

describe('linked server project paths', () => {
  it('builds a project path with encoded server id and directory', () => {
    expect(getServerProjectPath('srv_kitchen', '/home/me/app')).toBe(
      '/servers/srv_kitchen/projects?directory=%2Fhome%2Fme%2Fapp'
    );
    expect(getServerProjectPath('srv a/b', '/srv/my app')).toBe(
      '/servers/srv%20a%2Fb/projects?directory=%2Fsrv%2Fmy%20app'
    );
  });

  it('parses the server id and decoded directory from a project route', () => {
    expect(
      parseServerProjectRoute('/servers/srv_kitchen/projects', '?directory=%2Fhome%2Fme%2Fapp')
    ).toEqual({ serverId: 'srv_kitchen', directory: '/home/me/app' });
  });

  it('returns null without a directory or for other routes', () => {
    expect(parseServerProjectRoute('/servers/srv_kitchen/projects', '')).toBeNull();
    expect(parseServerProjectRoute('/servers/srv_kitchen', '?directory=%2Fhome%2Fme')).toBeNull();
  });
});

describe('parseServerSessionRoute', () => {
  it('parses a linked-server session route', () => {
    expect(parseServerSessionRoute('/servers/srv_kitchen/sessions/ses_1')).toEqual({
      serverId: 'srv_kitchen',
      sessionId: 'ses_1',
    });
  });

  it('returns null for other routes', () => {
    expect(parseServerSessionRoute('/servers/srv_kitchen')).toBeNull();
    expect(parseServerSessionRoute('/repos/5/sessions/ses_1')).toBeNull();
  });

  it('returns null for a malformed server id segment', () => {
    expect(parseServerSessionRoute('/servers/%E0%A4%A/sessions/ses_1')).toBeNull();
  });

  it('returns null for a malformed session id segment', () => {
    expect(parseServerSessionRoute('/servers/srv_kitchen/sessions/%E0%A4%A')).toBeNull();
  });

  it('decodes valid encoded segments', () => {
    expect(parseServerSessionRoute('/servers/srv%20a%2Fb/sessions/ses%201')).toEqual({
      serverId: 'srv a/b',
      sessionId: 'ses 1',
    });
  });
});

describe('parseActivePickerSession', () => {
  it('reads a local session route on the local server', () => {
    expect(parseActivePickerSession('/repos/5/sessions/ses_1')).toEqual({
      sessionId: 'ses_1',
      serverId: LOCAL_OPENCODE_SERVER_ID,
    });
  });

  it('reads a linked-server session route on its own server', () => {
    expect(parseActivePickerSession('/servers/srv_kitchen/sessions/ses_1')).toEqual({
      sessionId: 'ses_1',
      serverId: 'srv_kitchen',
    });
  });

  it('returns no session outside a session route', () => {
    expect(parseActivePickerSession('/repos/5')).toEqual({});
    expect(parseActivePickerSession('/servers/srv_kitchen/projects')).toEqual({});
  });
});

describe('return target helpers', () => {
  it('adds encoded returnTo params for internal paths', () => {
    expect(getPathWithReturnTo('/repos/5/schedules', '/repos/5/sessions/abc?assistant=1')).toBe(
      '/repos/5/schedules?returnTo=%2Frepos%2F5%2Fsessions%2Fabc%3Fassistant%3D1'
    );
  });

  it('reads returnTo params and falls back for unsafe values', () => {
    expect(getReturnToPath('?returnTo=%2Frepos%2F5%2Fsessions%2Fabc%3Fassistant%3D1', '/repos/5')).toBe(
      '/repos/5/sessions/abc?assistant=1'
    );
    expect(getReturnToPath('?returnTo=https%3A%2F%2Fexample.com', '/repos/5')).toBe('/repos/5');
  });
});

