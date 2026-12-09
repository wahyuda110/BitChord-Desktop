// web/desktop/src/bridgeRouter.ts — implements the full @bitchord/shared BridgeMethods protocol over Electron IPC
import { app, type BrowserWindow, ipcMain } from 'electron';
import {
  BRIDGE_PROTOCOL,
  errorResponse,
  isBridgeRequest,
  okResponse,
  type BridgeErrorCode,
  type BridgeEvent,
  type BridgeRequest,
  type BridgeResponse,
  type Capability,
} from '@bitchord/shared/bridge';
import { openDiscordConnect, openSpotifyLogin, openYoutubeLogin } from './authWindows';
import { getWindowsAudioOutputInfo } from './services/audioOutput';
import * as discord from './services/discord';
import { addonFetch, grantedOrigins, lyricsFetch } from './services/lyrics';
import { inspectModuleIndex, searchModuleIndex, streamFromModuleIndex } from './services/modules';
import * as mornye from './services/mornye';
import * as spotify from './services/spotify';
import * as ytAuth from './services/ytAuth';
import { ytFetch } from './services/ytFetch';

const CAPABILITIES: Capability[] = ['yt', 'yt.auth', 'yt.stats', 'addon', 'mornye', 'lyrics', 'spotify', 'discord'];

function failure(id: string, error: unknown): BridgeResponse {
  const known = (error as { code?: string } | null)?.code;
  const code: BridgeErrorCode =
    error instanceof spotify.SpotifyAuthError
      ? 'unauthenticated'
      : known === 'forbidden' || known === 'unauthenticated' || known === 'permission'
        ? known
        : error instanceof TypeError
          ? 'network'
          : 'internal';
  return errorResponse(id, code, error instanceof Error ? error.message : String(error));
}

export function registerBridgeRouter(
  getMainWindow: () => BrowserWindow | null,
  broadcast: (event: BridgeEvent) => void,
  iconPath?: string,
): void {
  discord.onDiscordState((data) => broadcast({ event: 'discord.state', data }));
  mornye.initMornyeBridge(broadcast);

  ipcMain.handle('bitchord:open-yt-login', () => {
    openYoutubeLogin(getMainWindow(), broadcast, undefined, iconPath);
  });

  ipcMain.handle('bitchord:bridge', async (_ipcEvent, raw: unknown): Promise<BridgeResponse> => {
    if (!isBridgeRequest(raw)) {
      return errorResponse('invalid', 'protocol', 'Malformed bridge request.');
    }
    const request = raw;
    if (request.protocol !== BRIDGE_PROTOCOL) {
      return errorResponse(
        request.id,
        'protocol',
        `Page speaks protocol ${request.protocol}; BitChord Desktop speaks ${BRIDGE_PROTOCOL}.`,
      );
    }

    try {
      switch (request.method) {
        case 'ping':
          return okResponse<'ping'>(request.id, {
            version: app.getVersion(),
            protocol: BRIDGE_PROTOCOL,
            browser: 'chromium',
            capabilities: CAPABILITIES,
          });
        case 'yt.fetch':
          return okResponse<'yt.fetch'>(request.id, await ytFetch((request as BridgeRequest<'yt.fetch'>).params));
        case 'yt.authState':
          return okResponse<'yt.authState'>(
            request.id,
            await ytAuth.authState((request as BridgeRequest<'yt.authState'>).params.refresh === true),
          );
        case 'yt.selectChannel': {
          const state = await ytAuth.selectChannel((request as BridgeRequest<'yt.selectChannel'>).params.channelId);
          broadcast({ event: 'yt.authState', data: state });
          return okResponse<'yt.selectChannel'>(request.id, state);
        }
        case 'yt.setConnected': {
          const state = await ytAuth.setConnected((request as BridgeRequest<'yt.setConnected'>).params.connected === true);
          broadcast({ event: 'yt.authState', data: state });
          return okResponse<'yt.setConnected'>(request.id, state);
        }
        case 'addon.fetch':
          return okResponse<'addon.fetch'>(request.id, await addonFetch((request as BridgeRequest<'addon.fetch'>).params));
        case 'module.inspectIndex':
          return okResponse<'module.inspectIndex'>(
            request.id,
            await inspectModuleIndex((request as BridgeRequest<'module.inspectIndex'>).params.indexUrl),
          );
        case 'module.search': {
          const { indexUrl, query, limit } = (request as BridgeRequest<'module.search'>).params;
          return okResponse<'module.search'>(request.id, await searchModuleIndex(indexUrl, query, limit));
        }
        case 'module.stream': {
          const { indexUrl, trackKey, quality } = (request as BridgeRequest<'module.stream'>).params;
          return okResponse<'module.stream'>(request.id, await streamFromModuleIndex(indexUrl, trackKey, quality));
        }
        case 'audio.outputInfo':
          return okResponse<'audio.outputInfo'>(request.id, await getWindowsAudioOutputInfo());
        case 'mornye.state':
          return okResponse<'mornye.state'>(request.id, mornye.getMornyeState());
        case 'mornye.syncRegistry':
          return okResponse<'mornye.syncRegistry'>(request.id, await mornye.syncMornyeRegistry());
        case 'mornye.install':
          return okResponse<'mornye.install'>(
            request.id,
            await mornye.installMornyeAddon((request as BridgeRequest<'mornye.install'>).params.idOrUrl),
          );
        case 'mornye.remove':
          return okResponse<'mornye.remove'>(
            request.id,
            await mornye.removeMornyeAddon((request as BridgeRequest<'mornye.remove'>).params.id),
          );
        case 'mornye.setEnabled': {
          const { id, enabled } = (request as BridgeRequest<'mornye.setEnabled'>).params;
          return okResponse<'mornye.setEnabled'>(request.id, mornye.setMornyeAddonEnabled(id, enabled));
        }
        case 'mornye.saveSettings': {
          const { id, settings } = (request as BridgeRequest<'mornye.saveSettings'>).params;
          return okResponse<'mornye.saveSettings'>(request.id, await mornye.saveMornyeAddonSettings(id, settings));
        }
        case 'mornye.test':
          return okResponse<'mornye.test'>(
            request.id,
            await mornye.testMornyeAddon((request as BridgeRequest<'mornye.test'>).params.id),
          );
        case 'mornye.search': {
          const { query, addonId, limit } = (request as BridgeRequest<'mornye.search'>).params;
          return okResponse<'mornye.search'>(request.id, await mornye.searchMornyeTracks(query, addonId, limit));
        }
        case 'mornye.download': {
          const { track, quality } = (request as BridgeRequest<'mornye.download'>).params;
          return okResponse<'mornye.download'>(request.id, await mornye.enqueueMornyeDownload(track, quality));
        }
        case 'mornye.downloadDirect':
          return okResponse<'mornye.downloadDirect'>(
            request.id,
            await mornye.enqueueDirectDownload((request as BridgeRequest<'mornye.downloadDirect'>).params),
          );
        case 'mornye.pickVaultDir':
          return okResponse<'mornye.pickVaultDir'>(request.id, await mornye.pickVaultDirectory(getMainWindow()));
        case 'mornye.openVaultDir':
          return okResponse<'mornye.openVaultDir'>(request.id, await mornye.openVaultDirectory());
        case 'mornye.addScanDir':
          return okResponse<'mornye.addScanDir'>(request.id, await mornye.addScanDirectory(getMainWindow()));
        case 'mornye.removeScanDir':
          return okResponse<'mornye.removeScanDir'>(
            request.id,
            mornye.removeScanDirectory((request as BridgeRequest<'mornye.removeScanDir'>).params.dir),
          );
        case 'mornye.rescanDirs':
          return okResponse<'mornye.rescanDirs'>(request.id, mornye.rescanDirectories());
        case 'mornye.importFiles':
          return okResponse<'mornye.importFiles'>(request.id, await mornye.importLocalVaultFiles(getMainWindow()));
        case 'mornye.deleteVaultTrack': {
          const { id, deleteFile } = (request as BridgeRequest<'mornye.deleteVaultTrack'>).params;
          return okResponse<'mornye.deleteVaultTrack'>(request.id, mornye.deleteLocalVaultTrack(id, deleteFile));
        }
        case 'mornye.startAuth':
          return okResponse<'mornye.startAuth'>(
            request.id,
            await mornye.startMornyeAuth((request as BridgeRequest<'mornye.startAuth'>).params.id),
          );
        case 'mornye.completeAuth': {
          const { id, callbackOrGrant } = (request as BridgeRequest<'mornye.completeAuth'>).params;
          return okResponse<'mornye.completeAuth'>(request.id, await mornye.completeMornyeAuth(callbackOrGrant, id));
        }
        case 'upstream.status':
          return okResponse<'upstream.status'>(request.id, mornye.getUpstreamStatus());
        case 'upstream.sync':
          return okResponse<'upstream.sync'>(request.id, await mornye.syncUpstreamStatus());
        case 'lyrics.fetch':
          return okResponse<'lyrics.fetch'>(request.id, await lyricsFetch((request as BridgeRequest<'lyrics.fetch'>).params));
        case 'lyrics.permissions':
          return okResponse<'lyrics.permissions'>(request.id, {
            granted: grantedOrigins((request as BridgeRequest<'lyrics.permissions'>).params.origins ?? []),
          });
        case 'lyrics.requestPermissions':
          return okResponse<'lyrics.requestPermissions'>(request.id, {});
        case 'spotify.authState': {
          if ((request as BridgeRequest<'spotify.authState'>).params.refresh) spotify.invalidateSession();
          return okResponse<'spotify.authState'>(request.id, await spotify.authState());
        }
        case 'spotify.setConnected': {
          const state = await spotify.setConnected((request as BridgeRequest<'spotify.setConnected'>).params.connected === true);
          broadcast({ event: 'spotify.authState', data: state });
          return okResponse<'spotify.setConnected'>(request.id, state);
        }
        case 'spotify.signIn':
          openSpotifyLogin(getMainWindow(), broadcast, undefined, iconPath);
          return okResponse<'spotify.signIn'>(request.id, {});
        case 'spotify.playlists': {
          const { offset } = (request as BridgeRequest<'spotify.playlists'>).params;
          return okResponse<'spotify.playlists'>(request.id, await spotify.playlists(offset ?? 0));
        }
        case 'spotify.tracks': {
          const { playlistId, offset } = (request as BridgeRequest<'spotify.tracks'>).params;
          return okResponse<'spotify.tracks'>(request.id, await spotify.tracks(playlistId, offset ?? 0));
        }
        case 'spotify.playlist':
          return okResponse<'spotify.playlist'>(
            request.id,
            await spotify.playlistInfo((request as BridgeRequest<'spotify.playlist'>).params.playlistId),
          );
        case 'spotify.searchTracks':
          return okResponse<'spotify.searchTracks'>(
            request.id,
            await spotify.searchTracks((request as BridgeRequest<'spotify.searchTracks'>).params.query),
          );
        case 'spotify.searchCatalog':
          return okResponse<'spotify.searchCatalog'>(
            request.id,
            await spotify.searchCatalog((request as BridgeRequest<'spotify.searchCatalog'>).params.query),
          );
        case 'spotify.album':
          return okResponse<'spotify.album'>(
            request.id,
            await spotify.albumInfo((request as BridgeRequest<'spotify.album'>).params.albumId),
          );
        case 'spotify.canvas':
          return okResponse<'spotify.canvas'>(request.id, {
            url: await spotify.canvas((request as BridgeRequest<'spotify.canvas'>).params.trackId),
          });
        case 'discord.state':
          return okResponse<'discord.state'>(request.id, discord.discordState());
        case 'discord.connect':
          openDiscordConnect(getMainWindow(), broadcast, iconPath);
          return okResponse<'discord.connect'>(request.id, {});
        case 'discord.disconnect':
          return okResponse<'discord.disconnect'>(request.id, discord.disconnect());
        case 'discord.setEnabled':
          return okResponse<'discord.setEnabled'>(
            request.id,
            discord.setEnabled((request as BridgeRequest<'discord.setEnabled'>).params.enabled === true),
          );
        case 'discord.presence': {
          const { track, options } = (request as BridgeRequest<'discord.presence'>).params;
          await discord.setPresence(track, options);
          return okResponse<'discord.presence'>(request.id, {});
        }
        default:
          return errorResponse(request.id, 'unsupported', `${request.method} is not supported.`);
      }
    } catch (error) {
      return failure(request.id, error);
    }
  });
}
