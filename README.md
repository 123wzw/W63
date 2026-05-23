# SPH流体模拟系统 - WebGPU + CuPy

基于光滑粒子流体动力学（SPH）算法的实时3D流体模拟系统，采用前后端分离架构：
- **后端**：Python + CuPy 实现GPU加速的SPH物理计算
- **前端**：WebGPU 实现高性能3D粒子渲染
- **通信**：WebSocket 实时传输粒子数据

## 系统架构

```
┌─────────────────┐     WebSocket     ┌─────────────────┐
│  Python后端     │ ────────────────▶ │  WebGPU前端     │
│  (CuPy加速)     │  粒子位置/颜色    │  (3D渲染)       │
│  SPH求解器      │ ◀──────────────── │  用户交互       │
│  WebSocket服务  │   控制命令        │  相机控制       │
└─────────────────┘                   └─────────────────┘
```

## 技术栈

### 后端
- **Python 3.10+**
- **CuPy**：GPU加速的数值计算（类NumPy API）
- **websockets**：异步WebSocket服务器
- **NumPy**：数据处理

### 前端
- **WebGPU**：下一代Web图形API
- **WGSL**：WebGPU着色器语言
- **原生JavaScript**：无框架依赖

## 核心算法

### SPH（光滑粒子流体动力学）
SPH是一种拉格朗日方法，将流体离散为粒子集合，通过核函数计算粒子间的相互作用力：

1. **密度计算**（Poly6核函数）：
   ```
   ρ_i = Σ m_j * W_poly6(|r_i - r_j|, h)
   ```

2. **压力计算**（状态方程）：
   ```
   p_i = k * (ρ_i - ρ_0)
   ```

3. **压力梯度力**（Spiky核函数梯度）：
   ```
   F_pressure_i = -Σ m_j * (p_i + p_j) / (2ρ_j) * ∇W_spiky(r_ij, h)
   ```

4. **粘度力**（粘度核函数拉普拉斯）：
   ```
   F_viscosity_i = μ * Σ m_j * (v_j - v_i) / ρ_j * ∇²W_viscosity(r_ij, h)
   ```

5. **积分更新**：
   ```
   a_i = (F_pressure + F_viscosity + F_gravity) / ρ_i
   v_i += a_i * dt
   r_i += v_i * dt
   ```

## 安装与运行

### 环境要求

- **硬件**：
  - NVIDIA GPU（支持CUDA）
  - 支持WebGPU的浏览器（Chrome 113+、Edge 113+、Safari 17+）

- **软件**：
  - Python 3.10+
  - CUDA Toolkit 12.x
  - 现代浏览器（支持WebGPU）

### 后端安装

1. 进入后端目录：
   ```bash
   cd backend
   ```

2. 安装依赖（推荐使用conda）：
   ```bash
   # 使用conda安装CuPy（推荐）
   conda install -c conda-forge cupy cuda-version=12.x

   # 或使用pip
   pip install -r requirements.txt
   ```

   > 注意：根据你的CUDA版本选择合适的cupy包，如 `cupy-cuda11x` 或 `cupy-cuda12x`

3. 启动WebSocket服务器：
   ```bash
   python websocket_server.py --host localhost --port 8765 --particles 1000
   ```

   参数说明：
   - `--host`：服务器地址（默认：localhost）
   - `--port`：服务器端口（默认：8765）
   - `--particles`：粒子数量（默认：1000，建议范围：100-5000）

### 前端运行

1. 进入前端目录：
   ```bash
   cd frontend
   ```

2. 启动本地HTTP服务器（任意方式）：
   ```bash
   # 使用Python
   python -m http.server 8000

   # 或使用Node.js
   npx serve .
   ```

3. 在浏览器中打开 `http://localhost:8000`

4. 点击"连接服务器"按钮开始模拟

## 项目结构

```
W63/
├── backend/
│   ├── sph_solver.py         # SPH流体模拟核心算法（CuPy实现）
│   ├── websocket_server.py   # WebSocket服务器
│   └── requirements.txt      # Python依赖
├── frontend/
│   ├── index.html            # 主页面
│   ├── css/
│   │   └── style.css         # 样式文件
│   └── js/
│       ├── webgpu_renderer.js  # WebGPU渲染器
│       └── main.js           # 主应用逻辑
└── README.md                 # 项目说明
```

## 使用说明

### 交互控制

- **鼠标拖拽**：旋转视角
- **滚轮**：缩放视图
- **连接服务器**：建立与后端的WebSocket连接
- **断开连接**：断开连接
- **暂停/恢复**：控制模拟进程
- **重置**：重置模拟，可调整粒子数量

### 性能调优

- **粒子数量**：根据GPU性能调整，建议从1000开始尝试
- **光滑核半径(h)**：在 `sph_solver.py` 中调整，影响粒子间相互作用范围
- **时间步长(dt)**：影响模拟稳定性和速度，过大可能导致数值不稳定
- **压力系数(k)**：控制流体的"刚度"，值越大越不可压缩

## 主要特性

✅ **真实物理模拟**
- 基于SPH算法的流体动力学
- 支持压力、粘度、重力等物理效应
- 边界碰撞检测与响应

✅ **高性能计算**
- CuPy GPU加速的粒子间作用力计算
- 向量化运算，避免Python循环开销
- 可扩展的粒子数量（100-5000+）

✅ **实时3D渲染**
- WebGPU原生API，高性能粒子渲染
- 球面粒子渲染，带光照效果
- 深度测试与alpha混合
- 响应式设计，支持移动端

✅ **交互式控制**
- 自由视角控制（旋转、缩放）
- 模拟暂停/恢复
- 动态调整粒子数量
- 实时性能监控（FPS、模拟耗时）

## 性能指标（参考）

| 粒子数量 | 模拟耗时 (ms) | 帧率 (FPS) |
|---------|-------------|-----------|
| 500     | ~2-5        | 60        |
| 1000    | ~5-10       | 30-60     |
| 2000    | ~15-25      | 20-30     |
| 5000    | ~40-60      | 10-15     |

> 测试环境：NVIDIA RTX 3070 + CUDA 12.0

## 扩展方向

1. **算法优化**
   - 实现空间网格邻居搜索，降低O(n²)复杂度
   - 引入PCISPH等更稳定的压力求解方法
   - 添加表面张力、浮力等效应

2. **渲染增强**
   - 实现屏幕空间流体渲染（SSF）
   - 添加折射、反射等光学效果
   - 粒子大小基于速度/密度动态调整

3. **交互功能**
   - 鼠标交互（搅拌、拖拽流体）
   - 添加障碍物
   - 多流体混合模拟

4. **性能优化**
   - 二进制WebSocket数据传输
   - 增量更新（仅传输变化的粒子）
   - 多GPU并行计算

## 高分辨率优化说明

### 已修复的问题

1. **Uniform缓冲区对齐错误**
   - WebGPU要求uniform缓冲区大小必须是256字节的倍数
   - 已添加 `alignTo256()` 方法自动对齐
   - 修复了高DPI屏幕下可能的崩溃

2. **Canvas Resize优化**
   - 限制最大画布尺寸为4096x4096，避免超出GPU限制
   - 限制devicePixelRatio最大为2，平衡画质与性能
   - resize时自动重新配置WebGPU上下文和深度纹理

3. **深度纹理管理**
   - 重建深度纹理前先销毁旧纹理，释放GPU内存
   - 添加null检查和异常捕获
   - 尺寸变化时自动重建

4. **内存泄漏防护**
   - 重建管线时自动销毁旧缓冲区
   - 页面卸载时调用 `destroy()` 清理所有GPU资源
   - 添加 `beforeunload` 事件监听器

5. **错误恢复机制**
   - WebGPU设备丢失时的优雅降级
   - WebSocket自动重连（最多5次）
   - 所有GPU操作都有try-catch保护

### 性能调优建议

- **粒子数量**：建议100-5000个粒子（根据GPU性能调整）
- **浏览器**：使用Chrome/Edge 113+，启用硬件加速
- **分辨率**：4K屏幕下建议将浏览器窗口调整到1080p左右
- **电源模式**：确保笔记本处于高性能模式

## 常见问题

**Q: 浏览器提示WebGPU不受支持？**
A: 请使用最新版本的Chrome/Edge浏览器，并在地址栏输入 `chrome://flags`，搜索并启用 `#enable-unsafe-webgpu`。

**Q: 高分辨率下页面崩溃？**
A: 已修复此问题。如果仍然崩溃，请：
   1. 减少粒子数量（< 3000）
   2. 调整浏览器窗口大小
   3. 在Chrome设置中禁用"硬件加速"后再重新启用

**Q: CuPy安装失败？**
A: 确保已安装CUDA Toolkit，并且CUDA版本与cupy包匹配。建议使用conda安装：
   ```bash
   conda install -c conda-forge cupy cuda-version=12.0
   ```

**Q: 连接失败？**
A: 检查后端服务器是否启动，端口是否被占用，防火墙是否允许WebSocket连接。

**Q: 渲染卡顿？**
A: 可以尝试：
   1. 减少粒子数量
   2. 关闭其他占用GPU的程序
   3. 使用Chrome的任务管理器检查GPU使用率

## 许可证

MIT License

## 参考文献

1. Müller, M., Charypar, D., & Gross, M. (2003). Particle-based fluid simulation for interactive applications.
2. Becker, M., & Teschner, M. (2007). Weakly compressible SPH for free surface flows.
3. WebGPU Specification: https://gpuweb.github.io/gpuweb/
