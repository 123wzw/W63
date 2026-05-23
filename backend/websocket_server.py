import asyncio
import websockets
import json
import struct
import time
from sph_solver import SPHSolver
import numpy as np


class FluidSimulationServer:
    def __init__(self, host='localhost', port=8765, num_particles=1000):
        self.host = host
        self.port = port
        self.solver = SPHSolver(num_particles=num_particles)
        self.connected_clients = set()
        self.simulation_task = None
        self.running = False

    async def handle_client(self, websocket, path):
        print(f"客户端连接: {websocket.remote_address}")
        self.connected_clients.add(websocket)

        try:
            init_data = {
                'type': 'init',
                'num_particles': self.solver.num_particles,
                'domain_size': self.solver.domain_size,
                'params': self.solver.get_params()
            }
            await websocket.send(json.dumps(init_data))

            async for message in websocket:
                try:
                    data = json.loads(message)
                    if data.get('type') == 'reset':
                        self.solver = SPHSolver(
                            num_particles=data.get('num_particles', self.solver.num_particles)
                        )
                        print("模拟已重置")
                        init_data = {
                            'type': 'init',
                            'num_particles': self.solver.num_particles,
                            'domain_size': self.solver.domain_size,
                            'params': self.solver.get_params()
                        }
                        await websocket.send(json.dumps(init_data))
                    elif data.get('type') == 'pause':
                        self.running = False
                        print("模拟已暂停")
                    elif data.get('type') == 'resume':
                        self.running = True
                        print("模拟已恢复")
                    elif data.get('type') == 'update_param':
                        param_name = data.get('param')
                        param_value = data.get('value')
                        if param_name and param_value is not None:
                            self.solver.update_param(param_name, param_value)
                except Exception as e:
                    print(f"处理消息时出错: {e}")

        except websockets.exceptions.ConnectionClosed:
            print(f"客户端断开连接: {websocket.remote_address}")
        finally:
            self.connected_clients.remove(websocket)

    async def simulation_loop(self):
        while True:
            if self.running and len(self.connected_clients) > 0:
                step_start = time.time()
                self.solver.step()
                step_time = time.time() - step_start

                send_start = time.time()
                state = self.solver.get_state_json()
                state['type'] = 'frame'
                state['simulation_time'] = step_time

                message = json.dumps(state)

                if self.connected_clients:
                    await asyncio.gather(
                        *[client.send(message) for client in self.connected_clients],
                        return_exceptions=True
                    )

                send_time = time.time() - send_start
                total_time = step_time + send_time

                if total_time < 1/30:
                    await asyncio.sleep(1/30 - total_time)

                print(f"步长: {step_time*1000:.2f}ms, 发送: {send_time*1000:.2f}ms, FPS: {1/max(total_time, 0.001):.1f}")
            else:
                await asyncio.sleep(0.1)

    async def start(self):
        self.running = True
        print(f"启动WebSocket服务器: ws://{self.host}:{self.port}")
        print(f"粒子数量: {self.solver.num_particles}")
        print("等待客户端连接...")

        self.simulation_task = asyncio.create_task(self.simulation_loop())

        async with websockets.serve(self.handle_client, self.host, self.port):
            await self.simulation_task


def main():
    import argparse
    parser = argparse.ArgumentParser(description='SPH流体模拟WebSocket服务器')
    parser.add_argument('--host', default='localhost', help='服务器地址')
    parser.add_argument('--port', type=int, default=8765, help='服务器端口')
    parser.add_argument('--particles', type=int, default=1000, help='粒子数量')
    args = parser.parse_args()

    server = FluidSimulationServer(
        host=args.host,
        port=args.port,
        num_particles=args.particles
    )

    try:
        asyncio.run(server.start())
    except KeyboardInterrupt:
        print("\n服务器停止")


if __name__ == '__main__':
    main()
