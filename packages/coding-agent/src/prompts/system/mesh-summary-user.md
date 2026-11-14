<session>
{% if sessionName %}Name: {{ sessionName }}
{% endif %}Project: {{ cwd }}
</session>
{% if phases %}
<plan>
{% for phase in phases %}
{{ phase.name }}:
{% for task in phase.tasks %}
- [{{ task.status }}] {{ task.content }}
{% endfor %}
{% endfor %}
</plan>
{% endif %}
<requests>
{% for request in requests %}
<user>
{{ request }}
</user>
{% endfor %}
</requests>
{% if assistant %}
<latest-reply>
{{ assistant }}
</latest-reply>
{% endif %}
