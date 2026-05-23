import cupy as cp
import numpy as np


class SPHSolver:
    def __init__(self, num_particles=1000, domain_size=10.0):
        self.num_particles = num_particles
        self.domain_size = domain_size
        self.h = 0.5  # 光滑核半径
        self.mass = 1.0
        self.rho0 = 1000.0
        self.k = 1000.0  # 压力系数
        self.mu = 1.0  # 粘度系数
        self.g = cp.array([0.0, -9.8, 0.0], dtype=cp.float32)
        self.dt = 0.005
        self.boundary_damping = 0.5

        self.positions = None
        self.velocities = None
        self.densities = None
        self.pressures = None
        self.colors = None

        self._initialize_particles()

    def _initialize_particles(self):
        grid_size = int(cp.ceil(cp.power(self.num_particles, 1/3)).item())
        spacing = self.domain_size / (grid_size + 1)
        offset = spacing

        positions = []
        for i in range(grid_size):
            for j in range(grid_size):
                for k in range(grid_size):
                    if len(positions) < self.num_particles:
                        x = offset + i * spacing + cp.random.uniform(-0.1, 0.1)
                        y = offset + j * spacing + cp.random.uniform(-0.1, 0.1)
                        z = offset + k * spacing + cp.random.uniform(-0.1, 0.1)
                        positions.append([x, y, z])

        positions = positions[:self.num_particles]
        self.positions = cp.array(positions, dtype=cp.float32)
        self.velocities = cp.zeros_like(self.positions)
        self.densities = cp.ones(self.num_particles, dtype=cp.float32) * self.rho0
        self.pressures = cp.zeros(self.num_particles, dtype=cp.float32)

        self.colors = cp.random.uniform(0.3, 1.0, (self.num_particles, 3), dtype=cp.float32)
        self.colors[:, 0] *= 0.2
        self.colors[:, 1] *= 0.6
        self.colors[:, 2] = cp.clip(self.colors[:, 2], 0.7, 1.0)

    def _kernel_poly6(self, r_norm):
        h = self.h
        mask = r_norm <= h
        result = cp.zeros_like(r_norm)
        result[mask] = (315.0 / (64.0 * cp.pi * h**9)) * (h**2 - r_norm[mask]**2)**3
        return result

    def _kernel_spiky_grad(self, r, r_norm):
        h = self.h
        mask = (r_norm <= h) & (r_norm > 1e-8)
        result = cp.zeros_like(r)
        factor = -45.0 / (cp.pi * h**6)
        r_norm_masked = r_norm[mask][:, cp.newaxis]
        result[mask] = factor * (h - r_norm_masked)**2 * (r[mask] / r_norm_masked)
        return result

    def _kernel_viscosity_laplacian(self, r_norm):
        h = self.h
        mask = r_norm <= h
        result = cp.zeros_like(r_norm)
        result[mask] = (45.0 / (cp.pi * h**6)) * (h - r_norm[mask])
        return result

    def _compute_density_pressure(self):
        for i in range(self.num_particles):
            pi = self.positions[i]
            r = self.positions - pi
            r_norm = cp.linalg.norm(r, axis=1)
            density = cp.sum(self.mass * self._kernel_poly6(r_norm))
            self.densities[i] = density
            self.pressures[i] = self.k * (density - self.rho0)

    def _compute_forces(self):
        pressure_forces = cp.zeros_like(self.positions)
        viscosity_forces = cp.zeros_like(self.positions)

        for i in range(self.num_particles):
            pi = self.positions[i]
            vi = self.velocities[i]
            rho_i = self.densities[i]
            p_i = self.pressures[i]

            r = self.positions - pi
            r_norm = cp.linalg.norm(r, axis=1)

            valid = r_norm > 1e-8
            r_valid = r[valid]
            r_norm_valid = r_norm[valid]
            rho_j = self.densities[valid]
            p_j = self.pressures[valid]
            v_j = self.velocities[valid]

            spiky_grad = self._kernel_spiky_grad(r_valid, r_norm_valid)
            pressure_force = -self.mass * (p_i + p_j) / (2 * rho_j + 1e-8)
            pressure_forces[i] = cp.sum(pressure_force[:, cp.newaxis] * spiky_grad, axis=0)

            visc_lap = self._kernel_viscosity_laplacian(r_norm_valid)
            visc_force = self.mu * self.mass * (v_j - vi) / (rho_j + 1e-8) * visc_lap[:, cp.newaxis]
            viscosity_forces[i] = cp.sum(visc_force, axis=0)

        gravity_forces = self.g * self.densities[:, cp.newaxis]
        total_forces = pressure_forces + viscosity_forces + gravity_forces
        return total_forces

    def _enforce_boundary(self):
        for dim in range(3):
            low_mask = self.positions[:, dim] < 0
            high_mask = self.positions[:, dim] > self.domain_size

            self.positions[low_mask, dim] = 0
            self.velocities[low_mask, dim] *= -self.boundary_damping

            self.positions[high_mask, dim] = self.domain_size
            self.velocities[high_mask, dim] *= -self.boundary_damping

    def step(self):
        self._compute_density_pressure()
        forces = self._compute_forces()

        accelerations = forces / (self.densities[:, cp.newaxis] + 1e-8)
        self.velocities += accelerations * self.dt
        self.positions += self.velocities * self.dt

        self._enforce_boundary()

    def get_state(self):
        positions_np = cp.asnumpy(self.positions)
        colors_np = cp.asnumpy(self.colors)
        velocities_np = cp.asnumpy(self.velocities)

        return {
            'positions': positions_np.astype(np.float32).tobytes(),
            'colors': colors_np.astype(np.float32).tobytes(),
            'velocities': velocities_np.astype(np.float32).tobytes(),
            'num_particles': self.num_particles
        }

    def get_state_json(self):
        positions_np = cp.asnumpy(self.positions).tolist()
        colors_np = cp.asnumpy(self.colors).tolist()
        velocities_np = cp.asnumpy(self.velocities).tolist()

        return {
            'positions': positions_np,
            'colors': colors_np,
            'velocities': velocities_np,
            'num_particles': self.num_particles,
            'domain_size': self.domain_size
        }

    def get_params(self):
        return {
            'viscosity': float(self.mu),
            'pressure_k': float(self.k),
            'gravity': float(cp.abs(self.g[1]).get())
        }

    def update_param(self, param_name, value):
        try:
            value = float(value)
            if param_name == 'viscosity':
                self.mu = max(0.0, min(100.0, value))
                print(f"粘度系数已更新为: {self.mu}")
            elif param_name == 'pressure_k':
                self.k = max(10.0, min(10000.0, value))
                print(f"压力系数已更新为: {self.k}")
            elif param_name == 'gravity':
                gravity_y = -abs(max(0.0, min(50.0, value)))
                self.g = cp.array([0.0, gravity_y, 0.0], dtype=cp.float32)
                print(f"重力加速度已更新为: {abs(gravity_y)}")
            else:
                print(f"未知参数: {param_name}")
                return False
            return True
        except Exception as e:
            print(f"更新参数失败: {e}")
            return False
