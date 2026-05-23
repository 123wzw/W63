class FluidSimulationApp {
    constructor() {
        this.canvas = document.getElementById('webgpu-canvas');
        this.renderer = new WebGPURenderer(this.canvas);
        this.ws = null;
        this.connected = false;
        this.frameCount = 0;
        this.lastFpsUpdate = 0;
        this.fps = 0;
        this.simulationTime = 0;
        this.numParticles = 0;
        this.domainSize = 10.0;
        this.animationId = null;
        this.isPaused = false;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;

        this.params = {
            viscosity: 1.0,
            pressure: 1000,
            gravity: 9.8
        };

        this.paramUpdateThrottle = new Map();

        this.wsUrl = `ws://${window.location.hostname || 'localhost'}:8765`;

        this.ui = {
            status: document.getElementById('status'),
            fps: document.getElementById('fps'),
            particles: document.getElementById('particles'),
            simTime: document.getElementById('sim-time'),
            connectBtn: document.getElementById('connect-btn'),
            disconnectBtn: document.getElementById('disconnect-btn'),
            pauseBtn: document.getElementById('pause-btn'),
            resetBtn: document.getElementById('reset-btn'),
            particleCountInput: document.getElementById('particle-count'),
            viscositySlider: document.getElementById('viscosity-slider'),
            viscosityValue: document.getElementById('viscosity-value'),
            pressureSlider: document.getElementById('pressure-slider'),
            pressureValue: document.getElementById('pressure-value'),
            gravitySlider: document.getElementById('gravity-slider'),
            gravityValue: document.getElementById('gravity-value')
        };

        this.setupEventListeners();
    }

    setupEventListeners() {
        this.ui.connectBtn.addEventListener('click', () => this.connect());
        this.ui.disconnectBtn.addEventListener('click', () => this.disconnect());
        this.ui.pauseBtn.addEventListener('click', () => this.togglePause());
        this.ui.resetBtn.addEventListener('click', () => this.reset());

        this.ui.viscositySlider.addEventListener('input', (e) => {
            const value = parseFloat(e.target.value);
            this.params.viscosity = value;
            this.ui.viscosityValue.textContent = value.toFixed(2);
            this.sendParamUpdate('viscosity', value);
        });

        this.ui.pressureSlider.addEventListener('input', (e) => {
            const value = parseFloat(e.target.value);
            this.params.pressure = value;
            this.ui.pressureValue.textContent = value.toFixed(0);
            this.sendParamUpdate('pressure_k', value);
        });

        this.ui.gravitySlider.addEventListener('input', (e) => {
            const value = parseFloat(e.target.value);
            this.params.gravity = value;
            this.ui.gravityValue.textContent = value.toFixed(2);
            this.sendParamUpdate('gravity', value);
        });

        window.addEventListener('beforeunload', () => {
            this.cleanup();
        });

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.isPaused = true;
            } else if (this.connected) {
                this.isPaused = false;
            }
        });
    }

    sendParamUpdate(paramName, value) {
        if (!this.connected || !this.ws) return;

        const now = Date.now();
        const lastUpdate = this.paramUpdateThrottle.get(paramName) || 0;
        if (now - lastUpdate < 100) return;
        this.paramUpdateThrottle.set(paramName, now);

        try {
            this.ws.send(JSON.stringify({
                type: 'update_param',
                param: paramName,
                value: value
            }));
        } catch (e) {
            console.error('发送参数更新失败:', e);
        }
    }

    setParamSlidersEnabled(enabled) {
        this.ui.viscositySlider.disabled = !enabled;
        this.ui.pressureSlider.disabled = !enabled;
        this.ui.gravitySlider.disabled = !enabled;
    }

    async init() {
        try {
            await this.renderer.init();
            this.updateStatus('WebGPU初始化成功，请连接服务器', 'ready');
            this.startAnimation();
        } catch (error) {
            this.updateStatus(`WebGPU初始化失败: ${error.message}`, 'error');
            console.error('WebGPU初始化错误:', error);
            this.ui.connectBtn.disabled = true;
        }
    }

    connect() {
        if (this.connected) return;

        this.updateStatus('正在连接...', 'connecting');
        this.ws = new WebSocket(this.wsUrl);

        this.ws.onopen = () => {
            this.connected = true;
            this.reconnectAttempts = 0;
            this.isPaused = false;
            this.updateStatus('已连接', 'connected');
            this.ui.connectBtn.disabled = true;
            this.ui.disconnectBtn.disabled = false;
            this.ui.pauseBtn.disabled = false;
            this.ui.resetBtn.disabled = false;
            this.ui.pauseBtn.textContent = '暂停';
            this.setParamSlidersEnabled(true);
        };

        this.ws.onmessage = (event) => {
            if (this.isPaused) return;

            try {
                const data = JSON.parse(event.data);
                this.handleMessage(data);
            } catch (error) {
                console.error('解析消息失败:', error);
            }
        };

        this.ws.onerror = (error) => {
            this.updateStatus('连接错误', 'error');
            console.error('WebSocket错误:', error);
        };

        this.ws.onclose = (event) => {
            this.connected = false;
            this.updateStatus('已断开连接', 'disconnected');
            this.ui.connectBtn.disabled = false;
            this.ui.disconnectBtn.disabled = true;
            this.ui.pauseBtn.disabled = true;
            this.ui.resetBtn.disabled = true;
            this.setParamSlidersEnabled(false);

            if (!event.wasClean && this.reconnectAttempts < this.maxReconnectAttempts) {
                this.reconnectAttempts++;
                console.log(`尝试重连 (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
                setTimeout(() => {
                    if (!this.connected) {
                        this.connect();
                    }
                }, 2000 * this.reconnectAttempts);
            }
        };
    }

    disconnect() {
        this.reconnectAttempts = this.maxReconnectAttempts;
        if (this.ws) {
            this.ws.close(1000, '用户主动断开');
            this.ws = null;
        }
    }

    togglePause() {
        if (!this.connected) return;

        this.isPaused = !this.isPaused;
        const action = this.isPaused ? 'pause' : 'resume';

        try {
            this.ws.send(JSON.stringify({ type: action }));
            this.ui.pauseBtn.textContent = this.isPaused ? '恢复' : '暂停';
            this.updateStatus(this.isPaused ? '已暂停' : '已恢复', this.isPaused ? 'connecting' : 'connected');
        } catch (e) {
            console.error('发送控制命令失败:', e);
        }
    }

    reset() {
        if (!this.connected) return;

        const numParticles = parseInt(this.ui.particleCountInput.value) || 1000;
        const clampedParticles = Math.max(100, Math.min(numParticles, 10000));

        if (clampedParticles !== numParticles) {
            this.ui.particleCountInput.value = clampedParticles;
        }

        try {
            this.ws.send(JSON.stringify({
                type: 'reset',
                num_particles: clampedParticles
            }));
            this.updateStatus('正在重置模拟...', 'connecting');
        } catch (e) {
            console.error('发送重置命令失败:', e);
        }
    }

    handleMessage(data) {
        if (!data || !data.type) return;

        switch (data.type) {
            case 'init':
                this.handleInit(data);
                break;

            case 'frame':
                this.handleFrame(data);
                break;

            default:
                console.warn('未知消息类型:', data.type);
        }
    }

    handleInit(data) {
        this.numParticles = data.num_particles || 1000;
        this.domainSize = data.domain_size || 10.0;

        if (data.params) {
            this.params.viscosity = data.params.viscosity ?? this.params.viscosity;
            this.params.pressure = data.params.pressure_k ?? this.params.pressure;
            this.params.gravity = data.params.gravity ?? this.params.gravity;

            this.ui.viscositySlider.value = this.params.viscosity;
            this.ui.viscosityValue.textContent = this.params.viscosity.toFixed(2);
            this.ui.pressureSlider.value = this.params.pressure;
            this.ui.pressureValue.textContent = this.params.pressure.toFixed(0);
            this.ui.gravitySlider.value = this.params.gravity;
            this.ui.gravityValue.textContent = this.params.gravity.toFixed(2);
        }

        this.renderer.domainSize = this.domainSize;
        this.renderer.createPipeline(this.numParticles);

        this.ui.particles.textContent = this.numParticles.toLocaleString();
        this.updateStatus('模拟已就绪', 'connected');
    }

    handleFrame(data) {
        const positions = data.positions;
        const colors = data.colors;

        if (positions && colors && positions.length > 0 && colors.length > 0) {
            this.renderer.updateParticleData(positions, colors);
        }

        this.simulationTime = data.simulation_time || 0;
        this.ui.simTime.textContent = (this.simulationTime * 1000).toFixed(1);
    }

    updateStatus(message, state) {
        this.ui.status.textContent = message;
        this.ui.status.className = `status ${state}`;
    }

    startAnimation() {
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
        }

        const animate = () => {
            this.animationId = requestAnimationFrame(animate);

            this.frameCount++;
            const now = performance.now();
            if (now - this.lastFpsUpdate >= 1000) {
                this.fps = this.frameCount;
                this.frameCount = 0;
                this.lastFpsUpdate = now;
                this.ui.fps.textContent = this.fps;
            }

            if (!this.isPaused) {
                this.renderer.render();
            }
        };

        animate();
    }

    stopAnimation() {
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
            this.animationId = null;
        }
    }

    cleanup() {
        this.stopAnimation();
        this.disconnect();

        if (this.renderer) {
            try {
                this.renderer.destroy();
            } catch (e) {
                console.error('清理渲染器失败:', e);
            }
        }
    }
}

window.addEventListener('DOMContentLoaded', async () => {
    const app = new FluidSimulationApp();
    await app.init();

    window.app = app;
});
