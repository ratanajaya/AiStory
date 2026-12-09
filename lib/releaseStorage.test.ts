import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ bucket: vi.fn(), bucketMetadata: vi.fn(), metadata: vi.fn(), download: vi.fn(), signed: vi.fn(), remove: vi.fn(), stream: vi.fn(), file: vi.fn() }));
vi.mock('@google-cloud/storage', () => ({ Storage: class {
  bucket = mocks.bucket;
} }));
import { releaseUploadUrl, verifyReleaseAudio, releaseAudioStream, deleteReleaseAudio } from '@/lib/releaseStorage';
const file = { segmentId: 's', partIndex: 0, whole: false, mimeType: 'audio/mpeg', byteSize: 100, objectKey: 'releases/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/0' };
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv('GCS_BUCKET_NAME', 'shared'); vi.stubEnv('GCS_CREDENTIALS', '');
  mocks.bucket.mockReturnValue({ getMetadata: mocks.bucketMetadata, file: mocks.file });
  mocks.file.mockReturnValue({ getMetadata: mocks.metadata, download: mocks.download, getSignedUrl: mocks.signed, delete: mocks.remove, createReadStream: mocks.stream });
  mocks.metadata.mockResolvedValue([{ size: '100', contentType: 'audio/mpeg' }]); mocks.download.mockResolvedValue([Buffer.from('ID3recording')]); mocks.signed.mockResolvedValue(['signed']);
});
afterEach(() => vi.unstubAllEnvs());
it('signs create-only uploads in the shared bucket without checking bucket privacy settings', async () => {
  expect(await releaseUploadUrl(file)).toBe('signed');
  expect(mocks.signed).toHaveBeenCalledWith(expect.objectContaining({ version: 'v4', action: 'write', contentType: 'audio/mpeg', extensionHeaders: { 'content-length': '100' }, queryParams: { ifGenerationMatch: '0' } }));
  expect(mocks.file).toHaveBeenCalledWith(file.objectKey);
  expect(mocks.bucket).toHaveBeenCalledWith('shared');
  expect(mocks.bucketMetadata).not.toHaveBeenCalled();
});
it('requires the existing storage bucket configuration before issuing an upload URL', async () => {
  vi.stubEnv('GCS_BUCKET_NAME', '');
  await expect(releaseUploadUrl(file)).rejects.toThrow('not configured'); expect(mocks.signed).not.toHaveBeenCalled();
});
it('verifies byte size, MIME and recognizable audio contents', async () => {
  await verifyReleaseAudio(file);
  expect(mocks.bucket).toHaveBeenCalledWith('shared');
  expect(mocks.bucketMetadata).not.toHaveBeenCalled();
  mocks.metadata.mockResolvedValue([{ size: '101', contentType: 'audio/mpeg' }]); await expect(verifyReleaseAudio(file)).rejects.toThrow('manifest');
  mocks.metadata.mockResolvedValue([{ size: '100', contentType: 'audio/mpeg' }]); mocks.download.mockResolvedValue([Buffer.from('<html>fake')]);
  await expect(verifyReleaseAudio(file)).rejects.toThrow('contents');
  mocks.metadata.mockResolvedValue([{ size: '100', contentType: 'audio/wav' }]); mocks.download.mockResolvedValue([Buffer.from('RIFFxxxxWAVE')]);
  await verifyReleaseAudio({ ...file, mimeType: 'audio/wav' });
});
it('streams only the requested range and restricts cleanup keys', async () => {
  mocks.stream.mockReturnValue(Readable.from(['audio'])); await releaseAudioStream(file.objectKey, { start: 5, end: 9 });
  expect(mocks.stream).toHaveBeenCalledWith({ start: 5, end: 9 });
  await expect(deleteReleaseAudio('template-images/file')).rejects.toThrow('Invalid');
  await deleteReleaseAudio(file.objectKey); expect(mocks.remove).toHaveBeenCalledWith({ ignoreNotFound: true });
  expect(mocks.bucket.mock.calls).toEqual([['shared'], ['shared']]);
  expect(mocks.bucketMetadata).not.toHaveBeenCalled();
});
