declare module 'gltf-validator' {
  export interface GltfValidatorIssueMessage {
    code?: string;
    message?: string;
    severity?: number;
    pointer?: string;
  }

  export interface GltfValidatorReport {
    mimeType?: string;
    validatorVersion?: string;
    issues: {
      numErrors: number;
      numWarnings: number;
      numInfos: number;
      numHints: number;
      messages?: GltfValidatorIssueMessage[];
      truncated?: boolean;
    };
  }

  export function validateBytes(
    data: Uint8Array,
    options?: Record<string, unknown>
  ): Promise<GltfValidatorReport>;
}
