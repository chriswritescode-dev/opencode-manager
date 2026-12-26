import { z } from 'zod'
import { fetchWrapper, jsonRequestOptions } from './fetchWrapper'
import { API_BASE_URL } from '@/config'

const sshHostKeyResponseSchema = z.object({
  success: z.boolean(),
  error: z.string().optional(),
})

type SSHHostKeyResponse = z.infer<typeof sshHostKeyResponseSchema>

export async function respondSSHHostKey(requestId: string, approved: boolean): Promise<SSHHostKeyResponse> {
  const requestOptions = jsonRequestOptions('POST', { requestId, response: approved ? 'accept' : 'reject' })
  return fetchWrapper(`${API_BASE_URL}/api/ssh/host-key/respond`, sshHostKeyResponseSchema, requestOptions)
}
