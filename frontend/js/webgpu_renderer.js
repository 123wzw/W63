class WebGPURenderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.device = null;
        this.context = null;
        this.format = null;
        this.pipeline = null;
        this.uniformBuffer = null;
        this.positionBuffer = null;
        this.colorBuffer = null;
        this.bindGroup = null;
        this.depthTexture = null;
        this.numParticles = 0;
        this.domainSize = 10.0;
        this.maxPointSize = 64.0;
        this.minPointSize = 1.0;
        this.isInitialized = false;

        this.camera = {
            eye: [15, 12, 15],
            target: [5, 5, 5],
            up: [0, 1, 0],
            fov: Math.PI / 4,
            near: 0.1,
            far: 100.0
        };

        this.rotation = {
            x: 0,
            y: 0
        };

        this.isDragging = false;
        this.lastMousePos = { x: 0, y: 0 };
    }

    async init() {
        if (!navigator.gpu) {
            throw new Error('WebGPU不受支持，请使用Chrome 113+或Edge 113+浏览器');
        }

        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) {
            throw new Error('无法获取GPU适配器，请检查浏览器WebGPU支持');
        }

        this.device = await adapter.requestDevice();
        this.device.lost.then((info) => {
            console.warn('WebGPU设备丢失:', info.message);
            this.isInitialized = false;
        });

        this.context = this.canvas.getContext('webgpu');
        if (!this.context) {
            throw new Error('无法获取WebGPU上下文');
        }

        this.format = navigator.gpu.getPreferredCanvasFormat();
        this.configureContext();

        this.setupEventListeners();
        this.resize();
        this.isInitialized = true;
    }

    configureContext() {
        if (!this.context || !this.device) return;

        try {
            this.context.configure({
                device: this.device,
                format: this.format,
                alphaMode: 'premultiplied',
                usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
            });
        } catch (e) {
            console.error('配置WebGPU上下文失败:', e);
        }
    }

    setupEventListeners() {
        window.addEventListener('resize', () => {
            this.resize();
            this.configureContext();
            this.recreateDepthTexture();
        });

        this.canvas.addEventListener('mousedown', (e) => {
            this.isDragging = true;
            this.lastMousePos = { x: e.clientX, y: e.clientY };
        });

        this.canvas.addEventListener('mouseup', () => {
            this.isDragging = false;
        });

        this.canvas.addEventListener('mouseleave', () => {
            this.isDragging = false;
        });

        this.canvas.addEventListener('mousemove', (e) => {
            if (this.isDragging) {
                const dx = e.clientX - this.lastMousePos.x;
                const dy = e.clientY - this.lastMousePos.y;
                this.rotation.y += dx * 0.01;
                this.rotation.x += dy * 0.01;
                this.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.rotation.x));
                this.lastMousePos = { x: e.clientX, y: e.clientY };
            }
        });

        this.canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            const zoomFactor = e.deltaY > 0 ? 1.1 : 0.9;
            this.camera.eye = this.camera.eye.map((v, i) => {
                const dir = v - this.camera.target[i];
                return this.camera.target[i] + dir * zoomFactor;
            });
        }, { passive: false });
    }

    resize() {
        const width = this.canvas.clientWidth;
        const height = this.canvas.clientHeight;

        const maxSize = 4096;
        const dpr = Math.min(window.devicePixelRatio, 2);
        this.canvas.width = Math.min(Math.max(1, Math.floor(width * dpr)), maxSize);
        this.canvas.height = Math.min(Math.max(1, Math.floor(height * dpr)), maxSize);
    }

    recreateDepthTexture() {
        if (!this.device || this.canvas.width === 0 || this.canvas.height === 0) return;

        if (this.depthTexture) {
            this.depthTexture.destroy();
        }

        try {
            this.depthTexture = this.device.createTexture({
                size: [this.canvas.width, this.canvas.height],
                format: 'depth24plus',
                usage: GPUTextureUsage.RENDER_ATTACHMENT
            });
        } catch (e) {
            console.error('创建深度纹理失败:', e);
        }
    }

    createShaders() {
        const vertexShader = `
struct Uniforms {
    viewProjectionMatrix : mat4x4<f32>,
    modelMatrix : mat4x4<f32>,
    viewMatrix : mat4x4<f32>,
    projectionMatrix : mat4x4<f32>,
    cameraPos : vec3<f32>,
    pointSize : f32,
    domainSize : f32,
    maxPointSize : f32,
    minPointSize : f32,
    padding : vec2<f32>
};

@group(0) @binding(0)
var<uniform> uniforms : Uniforms;

struct VertexInput {
    @location(0) position : vec3<f32>,
    @location(1) color : vec3<f32>,
};

struct VertexOutput {
    @builtin(position) position : vec4<f32>,
    @location(0) color : vec3<f32>,
    @location(1) worldPos : vec3<f32>,
    @location(2) viewPos : vec3<f32>,
};

@vertex
fn vs_main(input : VertexInput) -> VertexOutput {
    var output : VertexOutput;
    let worldPos = input.position;
    let viewPos = uniforms.viewMatrix * vec4<f32>(worldPos, 1.0);
    let clipPos = uniforms.projectionMatrix * viewPos;

    output.position = clipPos;
    output.color = input.color;
    output.worldPos = worldPos;
    output.viewPos = viewPos.xyz;
    
    return output;
}
`;

        const fragmentShader = `
struct FragmentInput {
    @location(0) color : vec3<f32>,
    @location(1) worldPos : vec3<f32>,
    @location(2) viewPos : vec3<f32>,
};

struct FragmentOutput {
    @location(0) color : vec4<f32>,
};

@fragment
fn fs_main(input : FragmentInput) -> FragmentOutput {
    var output : FragmentOutput;
    
    let coord = vec2<f32>(f32(gl_FragCoord.x), f32(gl_FragCoord.y));
    let center = vec2<f32>(0.5, 0.5);
    let dist = distance(coord, center);
    
    if (dist > 0.5) {
        discard;
    }
    
    let alpha = smoothstep(0.5, 0.3, dist);
    let lightDir = normalize(vec3<f32>(0.5, 1.0, 0.5));
    let normal = normalize(vec3<f32>(coord - center, sqrt(max(0.25 - dist * dist, 0.0))));
    
    let ambient = 0.3;
    let diffuse = max(dot(normal, lightDir), 0.0) * 0.7;
    let viewDir = normalize(-input.viewPos);
    let halfDir = normalize(lightDir + viewDir);
    let specular = pow(max(dot(normal, halfDir), 0.0), 32.0) * 0.5;
    
    let lighting = ambient + diffuse + specular;
    let finalColor = input.color * lighting;
    
    output.color = vec4<f32>(finalColor, alpha);
    return output;
}
`;

        return { vertexShader, fragmentShader };
    }

    alignTo256(size) {
        return Math.ceil(size / 256) * 256;
    }

    createPipeline(numParticles) {
        if (!this.device) return;

        this.numParticles = Math.max(1, Math.min(numParticles, 100000));

        const { vertexShader, fragmentShader } = this.createShaders();

        let vertexModule, fragmentModule;
        try {
            vertexModule = this.device.createShaderModule({
                code: vertexShader
            });

            fragmentModule = this.device.createShaderModule({
                code: fragmentShader
            });
        } catch (e) {
            console.error('创建着色器模块失败:', e);
            return;
        }

        if (this.uniformBuffer) {
            this.uniformBuffer.destroy();
        }
        if (this.positionBuffer) {
            this.positionBuffer.destroy();
        }
        if (this.colorBuffer) {
            this.colorBuffer.destroy();
        }

        const baseUniformSize = 4 * 16 * 4 + 12 * 4;
        const uniformBufferSize = this.alignTo256(baseUniformSize);

        try {
            this.uniformBuffer = this.device.createBuffer({
                size: uniformBufferSize,
                usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
            });

            const positionBufferSize = numParticles * 3 * 4;
            this.positionBuffer = this.device.createBuffer({
                size: positionBufferSize,
                usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
            });

            const colorBufferSize = numParticles * 3 * 4;
            this.colorBuffer = this.device.createBuffer({
                size: colorBufferSize,
                usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
            });
        } catch (e) {
            console.error('创建缓冲区失败:', e);
            return;
        }

        const bindGroupLayout = this.device.createBindGroupLayout({
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.VERTEX,
                    buffer: { type: 'uniform', minBindingSize: baseUniformSize }
                }
            ]
        });

        this.bindGroup = this.device.createBindGroup({
            layout: bindGroupLayout,
            entries: [
                {
                    binding: 0,
                    resource: {
                        buffer: this.uniformBuffer,
                        offset: 0,
                        size: baseUniformSize
                    }
                }
            ]
        });

        const pipelineLayout = this.device.createPipelineLayout({
            bindGroupLayouts: [bindGroupLayout]
        });

        try {
            this.pipeline = this.device.createRenderPipeline({
                layout: pipelineLayout,
                vertex: {
                    module: vertexModule,
                    entryPoint: 'vs_main',
                    buffers: [
                        {
                            arrayStride: 3 * 4,
                            stepMode: 'vertex',
                            attributes: [
                                {
                                    shaderLocation: 0,
                                    offset: 0,
                                    format: 'float32x3'
                                }
                            ]
                        },
                        {
                            arrayStride: 3 * 4,
                            stepMode: 'vertex',
                            attributes: [
                                {
                                    shaderLocation: 1,
                                    offset: 0,
                                    format: 'float32x3'
                                }
                            ]
                        }
                    ]
                },
                fragment: {
                    module: fragmentModule,
                    entryPoint: 'fs_main',
                    targets: [
                        {
                            format: this.format,
                            blend: {
                                color: {
                                    srcFactor: 'src-alpha',
                                    dstFactor: 'one-minus-src-alpha',
                                    operation: 'add'
                                },
                                alpha: {
                                    srcFactor: 'one',
                                    dstFactor: 'one-minus-src-alpha',
                                    operation: 'add'
                                }
                            },
                            writeMask: GPUColorWrite.ALL
                        }
                    ]
                },
                primitive: {
                    topology: 'point-list',
                    cullMode: 'none'
                },
                depthStencil: {
                    depthWriteEnabled: true,
                    depthCompare: 'less',
                    format: 'depth24plus'
                }
            });
        } catch (e) {
            console.error('创建渲染管线失败:', e);
            return;
        }

        this.recreateDepthTexture();
    }

    mat4Perspective(fov, aspect, near, far) {
        const f = 1.0 / Math.tan(fov / 2);
        const nf = 1 / (near - far);
        return new Float32Array([
            f / aspect, 0, 0, 0,
            0, f, 0, 0,
            0, 0, (far + near) * nf, -1,
            0, 0, 2 * far * near * nf, 0
        ]);
    }

    mat4LookAt(eye, center, up) {
        const zAxis = this.normalize([
            eye[0] - center[0],
            eye[1] - center[1],
            eye[2] - center[2]
        ]);
        const xAxis = this.normalize(this.cross(up, zAxis));
        const yAxis = this.cross(zAxis, xAxis);

        return new Float32Array([
            xAxis[0], yAxis[0], zAxis[0], 0,
            xAxis[1], yAxis[1], zAxis[1], 0,
            xAxis[2], yAxis[2], zAxis[2], 0,
            -this.dot(xAxis, eye), -this.dot(yAxis, eye), -this.dot(zAxis, eye), 1
        ]);
    }

    mat4Multiply(a, b) {
        const result = new Float32Array(16);
        for (let i = 0; i < 4; i++) {
            for (let j = 0; j < 4; j++) {
                result[i * 4 + j] =
                    a[i * 4] * b[j] +
                    a[i * 4 + 1] * b[j + 4] +
                    a[i * 4 + 2] * b[j + 8] +
                    a[i * 4 + 3] * b[j + 12];
            }
        }
        return result;
    }

    normalize(v) {
        const len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
        if (len < 1e-8) return [0, 0, 0];
        return [v[0] / len, v[1] / len, v[2] / len];
    }

    cross(a, b) {
        return [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0]
        ];
    }

    dot(a, b) {
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    }

    rotateAroundTarget(eye, target, rotX, rotY) {
        const dx = eye[0] - target[0];
        const dy = eye[1] - target[1];
        const dz = eye[2] - target[2];

        const cosY = Math.cos(rotY);
        const sinY = Math.sin(rotY);
        const x1 = dx * cosY - dz * sinY;
        const z1 = dx * sinY + dz * cosY;

        const cosX = Math.cos(rotX);
        const sinX = Math.sin(rotX);
        const y2 = dy * cosX - z1 * sinX;
        const z2 = dy * sinX + z1 * cosX;

        return [
            target[0] + x1,
            target[1] + y2,
            target[2] + z2
        ];
    }

    updateUniforms() {
        if (!this.device || !this.uniformBuffer) return;

        const aspect = Math.max(0.01, this.canvas.width / this.canvas.height);
        const rotatedEye = this.rotateAroundTarget(
            this.camera.eye,
            this.camera.target,
            this.rotation.x,
            this.rotation.y
        );

        const viewMatrix = this.mat4LookAt(rotatedEye, this.camera.target, this.camera.up);
        const projectionMatrix = this.mat4Perspective(this.camera.fov, aspect, this.camera.near, this.camera.far);
        const viewProjectionMatrix = this.mat4Multiply(projectionMatrix, viewMatrix);

        const modelMatrix = new Float32Array([
            1, 0, 0, 0,
            0, 1, 0, 0,
            0, 0, 1, 0,
            0, 0, 0, 1
        ]);

        const data = new Float32Array(80);
        data.set(viewProjectionMatrix, 0);
        data.set(modelMatrix, 16);
        data.set(viewMatrix, 32);
        data.set(projectionMatrix, 48);
        data.set([rotatedEye[0], rotatedEye[1], rotatedEye[2]], 64);
        data[67] = 0.15;
        data[68] = this.domainSize;
        data[69] = this.maxPointSize;
        data[70] = this.minPointSize;

        try {
            this.device.queue.writeBuffer(this.uniformBuffer, 0, data.buffer, data.byteOffset, Math.min(data.byteLength, this.uniformBuffer.size));
        } catch (e) {
            console.error('写入uniform缓冲区失败:', e);
        }
    }

    updateParticleData(positions, colors) {
        if (!this.device || !this.positionBuffer || !this.colorBuffer) return;
        if (!positions || !colors || positions.length === 0 || colors.length === 0) return;

        const numParticles = Math.min(positions.length, this.numParticles);

        try {
            const positionData = new Float32Array(numParticles * 3);
            const colorData = new Float32Array(numParticles * 3);

            for (let i = 0; i < numParticles; i++) {
                const pos = positions[i];
                const col = colors[i];
                if (pos && pos.length >= 3) {
                    positionData[i * 3] = pos[0];
                    positionData[i * 3 + 1] = pos[1];
                    positionData[i * 3 + 2] = pos[2];
                }
                if (col && col.length >= 3) {
                    colorData[i * 3] = col[0];
                    colorData[i * 3 + 1] = col[1];
                    colorData[i * 3 + 2] = col[2];
                }
            }

            const positionBytesToWrite = Math.min(positionData.byteLength, this.positionBuffer.size);
            const colorBytesToWrite = Math.min(colorData.byteLength, this.colorBuffer.size);

            this.device.queue.writeBuffer(
                this.positionBuffer,
                0,
                positionData.buffer,
                positionData.byteOffset,
                positionBytesToWrite
            );

            this.device.queue.writeBuffer(
                this.colorBuffer,
                0,
                colorData.buffer,
                colorData.byteOffset,
                colorBytesToWrite
            );
        } catch (e) {
            console.error('更新粒子数据失败:', e);
        }
    }

    render() {
        if (!this.isInitialized || !this.pipeline || !this.device || !this.context) return;
        if (this.canvas.width === 0 || this.canvas.height === 0) return;

        this.updateUniforms();

        try {
            if (!this.depthTexture ||
                this.depthTexture.width !== this.canvas.width ||
                this.depthTexture.height !== this.canvas.height) {
                this.recreateDepthTexture();
            }

            if (!this.depthTexture) return;

            const commandEncoder = this.device.createCommandEncoder();

            const currentTexture = this.context.getCurrentTexture();
            if (!currentTexture) return;

            const renderPass = commandEncoder.beginRenderPass({
                colorAttachments: [
                    {
                        view: currentTexture.createView(),
                        clearValue: { r: 0.05, g: 0.08, b: 0.15, a: 1.0 },
                        loadOp: 'clear',
                        storeOp: 'store'
                    }
                ],
                depthStencilAttachment: {
                    view: this.depthTexture.createView(),
                    depthClearValue: 1.0,
                    depthLoadOp: 'clear',
                    depthStoreOp: 'store'
                }
            });

            renderPass.setPipeline(this.pipeline);
            renderPass.setBindGroup(0, this.bindGroup);
            renderPass.setVertexBuffer(0, this.positionBuffer);
            renderPass.setVertexBuffer(1, this.colorBuffer);
            renderPass.draw(this.numParticles);
            renderPass.end();

            const commandBuffer = commandEncoder.finish();
            this.device.queue.submit([commandBuffer]);
        } catch (e) {
            console.error('渲染失败:', e);
        }
    }

    destroy() {
        if (this.depthTexture) {
            this.depthTexture.destroy();
            this.depthTexture = null;
        }
        if (this.uniformBuffer) {
            this.uniformBuffer.destroy();
            this.uniformBuffer = null;
        }
        if (this.positionBuffer) {
            this.positionBuffer.destroy();
            this.positionBuffer = null;
        }
        if (this.colorBuffer) {
            this.colorBuffer.destroy();
            this.colorBuffer = null;
        }
        this.pipeline = null;
        this.bindGroup = null;
        this.isInitialized = false;
    }
}
