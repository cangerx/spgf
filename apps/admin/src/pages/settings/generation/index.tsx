import {
  ArrowRightOutlined,
  ClockCircleOutlined,
  SafetyOutlined,
  SwapOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { Link } from '@umijs/max';
import { Form, InputNumber, Switch } from 'antd';
import {
  type GenerationRisk,
  getGenerationRisk,
  updateGenerationRisk,
} from '@/services/spgf';
import { Panel, SettingsForm } from '../SettingsForm';

function Limit({
  name,
  label,
  max,
  unit,
  hint,
}: {
  name: Exclude<keyof GenerationRisk, 'failoverEnabled'>;
  label: string;
  max: number;
  unit: string;
  hint: string;
}) {
  return (
    <Form.Item
      name={name}
      label={label}
      extra={hint}
      rules={[
        {
          required: true,
          type: 'integer',
          min: 0,
          max,
          message: `请输入 0 至 ${max} 的整数`,
        },
      ]}
    >
      <InputNumber
        min={0}
        max={max}
        precision={0}
        suffix={unit}
        style={{ width: '100%' }}
      />
    </Form.Item>
  );
}

export default function GenerationSettingsPage() {
  return (
    <SettingsForm<GenerationRisk>
      title="生成风控与渠道策略"
      description="数值填 0 表示关闭对应限制。保存后仅影响新提交的任务。"
      submit="保存策略"
      load={getGenerationRisk}
      save={updateGenerationRisk}
    >
      <Panel title="用户任务限额" icon={<TeamOutlined />}>
        <Limit
          name="dailyLimit"
          label="每人每日任务上限"
          max={100000}
          unit="次 / 天"
          hint="北京时间零点重置。单次多图计一次，待核对任务占用额度，失败退款后恢复。"
        />
        <Limit
          name="concurrentLimit"
          label="每人并发任务上限"
          max={1000}
          unit="个"
          hint="仅计算提交中和生成中的任务，待核对任务不占并发名额。"
        />
      </Panel>
      <Panel title="时长与超时" icon={<ClockCircleOutlined />}>
        <Limit
          name="maxVideoSeconds"
          label="单个视频最长时长"
          max={86400}
          unit="秒"
          hint="开启后，提交视频时必须指定生成时长。参考视频的时长不计入上限。"
        />
        <Limit
          name="submitTimeoutSeconds"
          label="每个渠道的提交超时"
          max={3600}
          unit="秒"
          hint="从提交到收到完整响应，含流式输出。超时转入待核对，不自动重提。"
        />
      </Panel>
      <Panel
        title="渠道故障切换"
        icon={<SwapOutlined />}
        action={
          <Form.Item name="failoverEnabled" valuePropName="checked" noStyle>
            <Switch aria-label="启用渠道故障切换" />
          </Form.Item>
        }
      >
        <p>
          仅在遇到 429
          限流或连接未建立时，按优先级尝试相同协议的备用渠道。上游受理状态不明时停止切换。
        </p>
      </Panel>
      <Panel
        title="敏感词拦截"
        icon={<SafetyOutlined />}
        action={
          <Link to="/model-center/moderation?tab=keywords">
            管理敏感词 <ArrowRightOutlined />
          </Link>
        }
      >
        <p>
          图片、视频和对话请求在扣费前检查。命中已启用的敏感词会拦截提交，并在审核队列中记录命中词。
        </p>
      </Panel>
    </SettingsForm>
  );
}
